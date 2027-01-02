import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { decryptNin } from '../src/patients/nin-crypto';
import { PrismaService } from '../src/prisma/prisma.service';

const TEST_NIN_KEY = 'ab'.repeat(32);

/**
 * FR-PAT-01/02/03 against real Postgres: registration, duplicate warnings
 * (block on likely/probable unless confirmed), NIN encryption at rest, search.
 */
describe('FR-PAT patient registration (Postgres integration)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let container: StartedPostgreSqlContainer;
  let authHeader = '';

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    const connectionUri = container.getConnectionUri();
    process.env.DATABASE_URL = connectionUri;
    process.env.NIN_ENCRYPTION_KEY = TEST_NIN_KEY;
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    process.env.AUTH_PRIVATE_KEY_PEM = privateKey
      .export({ type: 'pkcs8', format: 'pem' })
      .toString();
    process.env.AUTH_PUBLIC_KEY_PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString();

    const candidates = [
      path.resolve(process.cwd(), '../../packages/db'),
      path.resolve(process.cwd(), 'packages/db'),
    ];
    const dbDir = candidates.find((c) => existsSync(c)) ?? candidates[0]!;
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: dbDir,
      env: { ...process.env, DATABASE_URL: connectionUri },
      stdio: 'pipe',
    });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  }, 240_000);

  afterAll(async () => {
    await app.close();
    await container.stop();
  }, 60_000);

  beforeEach(async () => {
    await prisma.patient.deleteMany({});
    await prisma.auditEvent.deleteMany({});
    await prisma.$executeRaw`TRUNCATE "RefreshToken", "OtpChallenge", "User" RESTART IDENTITY CASCADE`;
    // Authenticate once per test (global guard + patient:create permission).
    const phone = '+2348033456789';
    const requested = await request(app.getHttpServer()).post('/auth/otp/request').send({ phone });
    const verified = await request(app.getHttpServer())
      .post('/auth/otp/verify')
      .send({ phone, code: requested.body.devCode });
    authHeader = `Bearer ${verified.body.accessToken}`;
  });

  const basePatient = {
    fullName: 'Adaeze Obi',
    phone: '+2348033456789',
    language: 'en',
  };

  async function create(body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post('/patients')
      .set('Authorization', authHeader)
      .send(body);
  }

  it('registers a patient and returns the stored record', async () => {
    const res = await create({ ...basePatient, sex: 'female', location: 'Enugu' });
    expect(res.status).toBe(201);
    expect(res.body.patient).toMatchObject({
      fullName: 'Adaeze Obi',
      phone: '+2348033456789',
      sex: 'female',
      dateOfBirth: null,
    });
    expect(res.body.patient.id).toBeTruthy();
    expect(res.body.duplicateCandidates).toEqual([]);
  });

  it('blocks a likely duplicate (same name + phone) with 409, then allows after confirmation', async () => {
    await create(basePatient);

    const blocked = await create(basePatient);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('DUPLICATE_WARNING');
    expect(blocked.body.candidates[0]).toMatchObject({ verdict: 'likely_same_person' });

    const confirmed = await create({ ...basePatient, confirmDuplicate: true });
    expect(confirmed.status).toBe(201);
  });

  it('blocks a probable duplicate (shared family phone, different name)', async () => {
    await create(basePatient);
    const res = await create({ fullName: 'Chidi Obi', phone: '+2348033456789', language: 'en' });
    expect(res.status).toBe(409);
    expect(res.body.candidates[0].verdict).toBe('probable_duplicate');
  });

  it('creates with a non-blocking warning for a merely possible duplicate', async () => {
    await create(basePatient);
    const res = await create({
      fullName: 'Adaeze Obi Chukwu',
      phone: '+2348000000001',
      language: 'en',
    });
    expect(res.status).toBe(201);
    expect(res.body.duplicateCandidates[0]).toMatchObject({ verdict: 'possible_duplicate' });
  });

  it('stores the NIN encrypted, never in plaintext', async () => {
    const res = await create({ ...basePatient, nin: '12345678901' });
    expect(res.status).toBe(201);

    const stored = await prisma.patient.findUnique({ where: { id: res.body.patient.id } });
    expect(stored?.ninCiphertext).toBeTruthy();
    expect(stored?.ninCiphertext).not.toContain('12345678901');
    expect(decryptNin(stored!.ninCiphertext!, TEST_NIN_KEY)).toBe('12345678901');
  });

  it('validates input at the boundary', async () => {
    const unauthenticated = await request(app.getHttpServer()).post('/patients').send(basePatient);
    expect(unauthenticated.status).toBe(401);
    expect((await create({ ...basePatient, phone: '08033456789' })).status).toBe(400);
    expect((await create({ ...basePatient, nin: '12345' })).status).toBe(400);
    expect((await create({ phone: '+2348033456789' })).status).toBe(400);
  });

  it('searches by name substring and by phone, and fetches by id', async () => {
    const created = await create(basePatient);
    await create({ fullName: 'Musa Bello', phone: '+234905551234', language: 'ha' });

    const byName = await request(app.getHttpServer())
      .get('/patients?search=ada')
      .set('Authorization', authHeader);
    expect(byName.status).toBe(200);
    expect(byName.body.patients).toHaveLength(1);
    expect(byName.body.patients[0].fullName).toBe('Adaeze Obi');

    const byPhone = await request(app.getHttpServer())
      .get('/patients?search=+234905551234')
      .set('Authorization', authHeader);
    expect(byPhone.body.patients).toHaveLength(1);
    expect(byPhone.body.patients[0].fullName).toBe('Musa Bello');

    const byId = await request(app.getHttpServer())
      .get(`/patients/${created.body.patient.id}`)
      .set('Authorization', authHeader);
    expect(byId.status).toBe(200);
    expect(byId.body.fullName).toBe('Adaeze Obi');

    const missing = await request(app.getHttpServer())
      .get('/patients/pat_missing')
      .set('Authorization', authHeader);
    expect(missing.status).toBe(404);
  });
});
