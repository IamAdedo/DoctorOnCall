import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import argon2 from 'argon2';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

const PHONE = '+2348033456789';
const STAFF_PHONE = '+2349000000001';
const STAFF_PASSWORD = 'correct-horse-battery-staple';

/**
 * FR-AUTH-01/02/04/06/08 + FR-SYNC-01 against real Postgres:
 * OTP login, single-use codes, quota, refresh rotation + reuse revocation,
 * staff lockout, device enrollment.
 */
describe('FR-AUTH identity endpoints (Postgres integration)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let container: StartedPostgreSqlContainer;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    const connectionUri = container.getConnectionUri();
    process.env.DATABASE_URL = connectionUri;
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
    await prisma.$executeRaw`TRUNCATE "Device", "RefreshToken", "OtpChallenge", "User", "Patient", "AuditEvent" RESTART IDENTITY CASCADE`;
  });

  async function requestOtp(phone = PHONE) {
    return request(app.getHttpServer()).post('/auth/otp/request').send({ phone });
  }

  async function loginViaOtp(
    phone = PHONE,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    const requested = await requestOtp(phone);
    expect(requested.status).toBe(201);
    const verified = await request(app.getHttpServer())
      .post('/auth/otp/verify')
      .send({ phone, code: requested.body.devCode });
    expect(verified.status).toBe(200);
    return verified.body;
  }

  it('runs the OTP flow: request issues a code, verify creates the patient and a session', async () => {
    const requested = await requestOtp();
    expect(requested.status).toBe(201);
    expect(requested.body).toMatchObject({ phone: PHONE, expiresInSeconds: 600 });
    expect(requested.body.devCode).toMatch(/^\d{6}$/);

    const wrong = await request(app.getHttpServer())
      .post('/auth/otp/verify')
      .send({ phone: PHONE, code: '000000' });
    expect(wrong.status).toBe(401);

    const verified = await request(app.getHttpServer())
      .post('/auth/otp/verify')
      .send({ phone: PHONE, code: requested.body.devCode });
    expect(verified.status).toBe(200);
    expect(verified.body).toMatchObject({ role: 'patient', expiresInSeconds: 900 });
    expect(verified.body.accessToken).toBeTruthy();
    expect(verified.body.refreshToken).toBeTruthy();

    const user = await prisma.user.findUnique({ where: { phone: PHONE } });
    expect(user?.role).toBe('patient');
  });

  it('rejects OTP reuse after consumption', async () => {
    const requested = await requestOtp();
    const code = requested.body.devCode;
    const first = await request(app.getHttpServer())
      .post('/auth/otp/verify')
      .send({ phone: PHONE, code });
    expect(first.status).toBe(200);

    const second = await request(app.getHttpServer())
      .post('/auth/otp/verify')
      .send({ phone: PHONE, code });
    expect(second.status).toBe(401);
  });

  it('rate-limits OTP requests per phone per hour', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await requestOtp()).status).toBe(201);
    }
    const sixth = await requestOtp();
    expect(sixth.status).toBe(429);
  });

  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const session = await loginViaOtp();

    const rotated = await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: session.refreshToken });
    expect(rotated.status).toBe(200);
    expect(rotated.body.refreshToken).not.toBe(session.refreshToken);

    // Reusing the rotated-out token is treated as theft.
    const reuse = await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: session.refreshToken });
    expect(reuse.status).toBe(401);

    // The whole family is revoked, including the newest token.
    const afterReuse = await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: rotated.body.refreshToken });
    expect(afterReuse.status).toBe(401);
  });

  it('logout revokes the session family', async () => {
    const session = await loginViaOtp();
    const logout = await request(app.getHttpServer())
      .post('/auth/logout')
      .send({ refreshToken: session.refreshToken });
    expect(logout.status).toBe(204);

    const after = await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: session.refreshToken });
    expect(after.status).toBe(401);
  });

  it('locks staff accounts after repeated failures, then recovers after cool-down', async () => {
    await prisma.user.create({
      data: {
        phone: STAFF_PHONE,
        role: 'clinician',
        displayName: 'Dr Test',
        passwordHash: await argon2.hash(STAFF_PASSWORD),
      },
    });

    for (let i = 0; i < 5; i++) {
      const failed = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ phone: STAFF_PHONE, password: 'wrong-password' });
      expect(failed.status).toBe(401);
    }

    const locked = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ phone: STAFF_PHONE, password: STAFF_PASSWORD });
    expect(locked.status).toBe(423);

    // Simulate cool-down expiry.
    await prisma.user.update({
      where: { phone: STAFF_PHONE },
      data: { lockedUntil: new Date(Date.now() - 1000) },
    });
    const recovered = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ phone: STAFF_PHONE, password: STAFF_PASSWORD });
    expect(recovered.status).toBe(200);
    expect(recovered.body.role).toBe('clinician');

    const user = await prisma.user.findUnique({ where: { phone: STAFF_PHONE } });
    expect(user?.failedLoginAttempts).toBe(0);
    expect(user?.lockedUntil).toBeNull();
  });

  it('enrolls devices with a one-time secret and revokes them', async () => {
    const session = await loginViaOtp();
    const auth = { Authorization: `Bearer ${session.accessToken}` };

    const enrolled = await request(app.getHttpServer())
      .post('/devices')
      .set(auth)
      .send({ label: 'Clinic tablet 1', platform: 'android' });
    expect(enrolled.status).toBe(201);
    expect(enrolled.body.deviceSecret).toBeTruthy();

    const stored = await prisma.device.findUnique({ where: { id: enrolled.body.deviceId } });
    expect(stored?.credentialHash).not.toBe(enrolled.body.deviceSecret);
    expect(stored?.isRevoked).toBe(false);

    const listed = await request(app.getHttpServer()).get('/devices').set(auth);
    expect(listed.status).toBe(200);
    expect(listed.body.devices).toHaveLength(1);
    expect(listed.body.devices[0].credentialHash).toBeUndefined();

    const revoked = await request(app.getHttpServer())
      .post(`/devices/${enrolled.body.deviceId}/revoke`)
      .set(auth)
      .send({});
    expect(revoked.status).toBe(200);
    expect(revoked.body.isRevoked).toBe(true);

    const unauthenticated = await request(app.getHttpServer()).get('/devices');
    expect(unauthenticated.status).toBe(401);
  });
});
