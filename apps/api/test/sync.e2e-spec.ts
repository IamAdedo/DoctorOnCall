import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

let opCounter = 0;
function nextOpId(): string {
  opCounter += 1;
  return `018f3c9e-7a1b-7c2d-8e3f-${String(opCounter).padStart(12, '0')}`;
}

function operation(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    opId: nextOpId(),
    deviceId: 'dev_test',
    entityType: 'patient',
    entityId: 'pat_1',
    op: 'create',
    baseVersion: 0,
    payload: { fullName: 'Adaeze Obi', phone: '+2348033456789' },
    clientTimestamp: '2026-12-20T09:15:00.000Z',
    schemaVersion: 1,
    ...overrides,
  };
}

/**
 * FR-SYNC-02..06 against real Postgres: the server must reproduce the semantics
 * proven by the client simulation (exactly-once, conflicts, tombstones, paging).
 */
describe('FR-SYNC server endpoints (Postgres integration)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let container: StartedPostgreSqlContainer;
  let authHeader = '';

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    const connectionUri = container.getConnectionUri();
    process.env.DATABASE_URL = connectionUri;
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    process.env.AUTH_PRIVATE_KEY_PEM = privateKey
      .export({ type: 'pkcs8', format: 'pem' })
      .toString();
    process.env.AUTH_PUBLIC_KEY_PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString();

    // Vitest runs with the package dir (apps/api) as cwd under pnpm/turbo.
    const { existsSync } = await import('node:fs');
    const candidates = [
      path.resolve(process.cwd(), '../../packages/db'),
      path.resolve(process.cwd(), 'packages/db'),
    ];
    const dbDir = candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]!;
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
    // Restart the identity sequence too, so serverVersion assertions are exact.
    await prisma.$executeRaw`TRUNCATE "ProcessedOperation", "SyncChangeLog", "SyncEntity" RESTART IDENTITY`;
    await prisma.$executeRaw`TRUNCATE "RefreshToken", "OtpChallenge", "User" RESTART IDENTITY CASCADE`;
    // Authenticate once per test (global guard, FR-AUTH-04): OTP login as a patient.
    const phone = '+2348033456789';
    const requested = await request(app.getHttpServer()).post('/auth/otp/request').send({ phone });
    const verified = await request(app.getHttpServer())
      .post('/auth/otp/verify')
      .send({ phone, code: requested.body.devCode });
    authHeader = `Bearer ${verified.body.accessToken}`;
  });

  async function push(
    operations: Record<string, unknown>[],
  ): Promise<{ status: number; body: any }> {
    return request(app.getHttpServer())
      .post('/sync/push')
      .set('Authorization', authHeader)
      .send({ deviceId: 'dev_test', operations });
  }

  async function pull(cursor: number, limit: number): Promise<any> {
    const res = await request(app.getHttpServer())
      .get(`/sync/pull?cursor=${cursor}&limit=${limit}`)
      .set('Authorization', authHeader);
    expect(res.status).toBe(200);
    return res.body;
  }

  it('rejects unauthenticated push and pull (FR-AUTH-04)', async () => {
    const unauthenticatedPush = await request(app.getHttpServer())
      .post('/sync/push')
      .send({ deviceId: 'dev_test', operations: [operation()] });
    expect(unauthenticatedPush.status).toBe(401);

    const unauthenticatedPull = await request(app.getHttpServer()).get('/sync/pull?cursor=0');
    expect(unauthenticatedPull.status).toBe(401);
  });

  it('applies a create, replays idempotently, and serves the change on pull', async () => {
    const op = operation();
    const first = await push([op]);
    expect(first.status).toBe(201);
    expect(first.body.results).toEqual([
      expect.objectContaining({ opId: op['opId'], status: 'applied' }),
    ]);
    expect(first.body.results[0].serverEntity).toMatchObject({ id: 'pat_1', version: 1 });

    const replay = await push([op]);
    expect(replay.body.results[0].status).toBe('applied');

    const pulled = await pull(0, 100);
    expect(pulled.changes).toHaveLength(1);
    expect(pulled.changes[0]).toMatchObject({
      serverVersion: 1,
      entityId: 'pat_1',
      tombstone: false,
    });
    expect(pulled.nextCursor).toBe(1);
  });

  it('conflicts a stale update and returns the canonical server entity', async () => {
    const create = operation();
    await push([create]);
    const staleUpdate = operation({
      op: 'update',
      baseVersion: 0,
      payload: { fullName: 'Wrong Name' },
    });
    const res = await push([staleUpdate]);
    expect(res.body.results[0].status).toBe('conflict');
    expect(res.body.results[0].serverEntity).toMatchObject({
      id: 'pat_1',
      fullName: 'Adaeze Obi',
      version: 1,
    });
  });

  it('tombstones deletes and refuses to resurrect from stale writes', async () => {
    await push([operation()]);
    const del = operation({ op: 'delete', baseVersion: 1, payload: {} });
    const deleted = await push([del]);
    expect(deleted.body.results[0].status).toBe('applied');

    const pulled = await pull(0, 100);
    expect(pulled.changes).toHaveLength(2);
    expect(pulled.changes[1]).toMatchObject({ tombstone: true, version: 2 });

    const staleUpdate = operation({
      op: 'update',
      baseVersion: 1,
      payload: { fullName: 'Ghost' },
    });
    const res = await push([staleUpdate]);
    expect(res.body.results[0].status).toBe('conflict');
    expect(res.body.results[0].serverEntity).toMatchObject({ id: 'pat_1', deleted: true });

    const after = await pull(0, 100);
    expect(after.changes).toHaveLength(2); // still just create + delete
  });

  it('paginates pull by cursor', async () => {
    await push([
      operation({ entityId: 'pat_1' }),
      operation({ entityId: 'pat_2' }),
      operation({ entityId: 'pat_3' }),
    ]);
    const page1 = await pull(0, 2);
    expect(page1.changes).toHaveLength(2);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBe(2);

    const page2 = await pull(page1.nextCursor, 2);
    expect(page2.changes).toHaveLength(1);
    expect(page2.changes[0].entityId).toBe('pat_3');
    expect(page2.hasMore).toBe(false);
  });

  it('validates requests at the boundary', async () => {
    const badPush = await request(app.getHttpServer())
      .post('/sync/push')
      .set('Authorization', authHeader)
      .send({});
    expect(badPush.status).toBe(400);

    const badPull = await request(app.getHttpServer())
      .get('/sync/pull?cursor=-1')
      .set('Authorization', authHeader);
    expect(badPull.status).toBe(400);
  });
});
