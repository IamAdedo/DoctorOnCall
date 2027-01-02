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

const febrileTemplate = {
  id: 'adult-febrile',
  name: 'Adult febrile illness',
  version: 1,
  status: 'draft',
  defaultLocale: 'en',
  entryNodeId: 'fever',
  nodes: [
    {
      id: 'fever',
      type: 'question',
      promptKey: 'fever.prompt',
      answerType: 'boolean',
      next: { default: 'danger-signs' },
      redFlagAnswers: ['true'],
      escalateToOutcomeId: 'emergency-care',
    },
    {
      id: 'danger-signs',
      type: 'question',
      promptKey: 'danger.prompt',
      answerType: 'single',
      options: [
        { value: 'bleeding', labelKey: 'danger.bleeding' },
        { value: 'none', labelKey: 'danger.none' },
      ],
      next: { default: 'end-routine', byAnswer: { bleeding: 'end-urgent' } },
      redFlagAnswers: ['bleeding'],
      escalateToOutcomeId: 'emergency-care',
    },
    { id: 'end-urgent', type: 'outcome', outcomeId: 'urgent-care' },
    { id: 'end-routine', type: 'outcome', outcomeId: 'routine-care' },
  ],
  outcomes: [
    {
      id: 'emergency-care',
      urgency: 'emergency',
      adviceKey: 'advice.emergency',
      referralRequired: true,
    },
    { id: 'urgent-care', urgency: 'urgent', adviceKey: 'advice.urgent', referralRequired: true },
    {
      id: 'routine-care',
      urgency: 'routine',
      adviceKey: 'advice.routine',
      referralRequired: false,
    },
  ],
};

const febrileCatalogs = {
  en: {
    'fever.prompt': 'Do you have a fever now?',
    'danger.prompt': 'Are you experiencing any of these?',
    'danger.bleeding': 'Bleeding',
    'danger.none': 'None of these',
    'advice.emergency': 'Seek emergency care now.',
    'advice.urgent': 'See a clinician urgently.',
    'advice.routine': 'Routine care is appropriate.',
  },
};

/**
 * FR-TRI-03/04/06/08 against real Postgres: immutable publishing, session
 * lifecycle through the domain engine, red-flag floor, persisted answers.
 */
describe('FR-TRI triage API (Postgres integration)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let container: StartedPostgreSqlContainer;
  let sysadminHeader = '';
  let patientHeader = '';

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
    await prisma.$executeRaw`TRUNCATE "TriageAnswer", "TriageSession", "TriageTemplateVersion", "RefreshToken", "OtpChallenge", "User" RESTART IDENTITY CASCADE`;

    await prisma.user.create({
      data: {
        phone: '+2349000000001',
        role: 'sysadmin',
        displayName: 'Platform Admin',
        passwordHash: await argon2.hash('correct-horse-battery-staple'),
      },
    });
    const staffLogin = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ phone: '+2349000000001', password: 'correct-horse-battery-staple' });
    sysadminHeader = `Bearer ${staffLogin.body.accessToken}`;

    const phone = '+2348033456789';
    const requested = await request(app.getHttpServer()).post('/auth/otp/request').send({ phone });
    const verified = await request(app.getHttpServer())
      .post('/auth/otp/verify')
      .send({ phone, code: requested.body.devCode });
    patientHeader = `Bearer ${verified.body.accessToken}`;
  });

  async function publishTemplate(header: string, overrides: Record<string, unknown> = {}) {
    return request(app.getHttpServer())
      .post('/triage/templates')
      .set('Authorization', header)
      .send({
        template: febrileTemplate,
        catalogs: febrileCatalogs,
        requiredLocales: ['en'],
        ...overrides,
      });
  }

  async function startSession(body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post('/triage/sessions')
      .set('Authorization', patientHeader)
      .send(body);
  }

  it('publishes an immutable template version and refuses republication', async () => {
    const published = await publishTemplate(sysadminHeader);
    expect(published.status).toBe(201);
    expect(published.body).toEqual({
      templateId: 'adult-febrile',
      version: 1,
      status: 'published',
    });

    const again = await publishTemplate(sysadminHeader);
    expect(again.status).toBe(409);
  });

  it('rejects invalid templates with domain validation errors (422)', async () => {
    const broken = structuredClone(febrileTemplate);
    broken.nodes.push({
      id: 'orphan',
      type: 'info',
      promptKey: 'fever.prompt',
      next: 'end-routine',
    } as never);
    const res = await publishTemplate(sysadminHeader, { template: broken });
    expect(res.status).toBe(422);
    expect(res.body.errors).toContainEqual(expect.objectContaining({ code: 'unreachable_node' }));
  });

  it('forbids patients from publishing (403) and anonymous callers (401)', async () => {
    expect((await publishTemplate(patientHeader)).status).toBe(403);
    const anonymous = await request(app.getHttpServer())
      .post('/triage/templates')
      .send({ template: febrileTemplate, catalogs: febrileCatalogs, requiredLocales: ['en'] });
    expect(anonymous.status).toBe(401);
  });

  it('lists published templates for roles with template read access', async () => {
    await publishTemplate(sysadminHeader);
    const res = await request(app.getHttpServer())
      .get('/triage/templates')
      .set('Authorization', sysadminHeader);
    expect(res.status).toBe(200);
    expect(res.body.templates).toContainEqual(
      expect.objectContaining({ templateId: 'adult-febrile', version: 1, status: 'published' }),
    );
  });

  it('runs a session end-to-end with the red-flag floor persisted', async () => {
    await publishTemplate(sysadminHeader);

    const started = await startSession({ templateId: 'adult-febrile', patientId: 'pat_1' });
    expect(started.status).toBe(201);
    expect(started.body).toMatchObject({
      status: 'in_progress',
      currentNodeId: 'fever',
      templateVersion: 1,
      urgencyFloor: null,
      answerCount: 0,
    });
    const sessionId = started.body.id as string;

    const flagged = await request(app.getHttpServer())
      .post(`/triage/sessions/${sessionId}/answers`)
      .set('Authorization', patientHeader)
      .send({ value: true });
    expect(flagged.status).toBe(200);
    expect(flagged.body).toMatchObject({
      status: 'in_progress',
      currentNodeId: 'danger-signs',
      urgencyFloor: 'emergency',
      answerCount: 1,
    });

    const completed = await request(app.getHttpServer())
      .post(`/triage/sessions/${sessionId}/answers`)
      .set('Authorization', patientHeader)
      .send({ value: 'none' });
    expect(completed.status).toBe(200);
    expect(completed.body.outcome).toEqual({
      outcomeId: 'routine-care',
      urgency: 'emergency',
      baseUrgency: 'routine',
      adviceKey: 'advice.routine',
      referralRequired: true,
      escalated: true,
    });

    const detail = await request(app.getHttpServer())
      .get(`/triage/sessions/${sessionId}`)
      .set('Authorization', patientHeader);
    expect(detail.status).toBe(200);
    expect(detail.body.answers).toEqual([
      { nodeId: 'fever', value: true, sequence: 0 },
      { nodeId: 'danger-signs', value: 'none', sequence: 1 },
    ]);
  });

  it('rejects invalid answers (400) and answering a completed session (409)', async () => {
    await publishTemplate(sysadminHeader);
    const started = await startSession({ templateId: 'adult-febrile' });
    const sessionId = started.body.id as string;

    const invalid = await request(app.getHttpServer())
      .post(`/triage/sessions/${sessionId}/answers`)
      .set('Authorization', patientHeader)
      .send({ value: 'maybe' });
    expect(invalid.status).toBe(400);

    await request(app.getHttpServer())
      .post(`/triage/sessions/${sessionId}/answers`)
      .set('Authorization', patientHeader)
      .send({ value: false });
    await request(app.getHttpServer())
      .post(`/triage/sessions/${sessionId}/answers`)
      .set('Authorization', patientHeader)
      .send({ value: 'none' });
    const afterComplete = await request(app.getHttpServer())
      .post(`/triage/sessions/${sessionId}/answers`)
      .set('Authorization', patientHeader)
      .send({ value: false });
    expect(afterComplete.status).toBe(409);
  });

  it('returns 404 for unknown templates and sessions', async () => {
    expect((await startSession({ templateId: 'nope' })).status).toBe(404);
    const missing = await request(app.getHttpServer())
      .get('/triage/sessions/session_missing')
      .set('Authorization', patientHeader);
    expect(missing.status).toBe(404);
  });

  it('advances through info nodes explicitly', async () => {
    const infoTemplate = {
      id: 'shape-sample',
      name: 'Shape sample',
      version: 1,
      status: 'draft',
      defaultLocale: 'en',
      entryNodeId: 'intro',
      nodes: [
        { id: 'intro', type: 'info', promptKey: 'intro.prompt', next: 'temp' },
        {
          id: 'temp',
          type: 'question',
          promptKey: 'temp.prompt',
          answerType: 'number',
          min: 35,
          max: 42,
          next: { default: 'end' },
        },
        { id: 'end', type: 'outcome', outcomeId: 'routine-care' },
      ],
      outcomes: [
        {
          id: 'routine-care',
          urgency: 'routine',
          adviceKey: 'advice.routine',
          referralRequired: false,
        },
      ],
    };
    const catalogs = {
      en: {
        'intro.prompt': 'Welcome.',
        'temp.prompt': 'Temperature?',
        'advice.routine': 'Routine care is appropriate.',
      },
    };
    const published = await publishTemplate(sysadminHeader, {
      template: infoTemplate,
      catalogs,
    });
    expect(published.status).toBe(201);

    const started = await startSession({ templateId: 'shape-sample' });
    expect(started.body.currentNodeId).toBe('intro');
    const sessionId = started.body.id as string;

    const advanceTooEarly = await request(app.getHttpServer())
      .post(`/triage/sessions/${sessionId}/answers`)
      .set('Authorization', patientHeader)
      .send({ value: 38 });
    expect(advanceTooEarly.status).toBe(409);

    const advanced = await request(app.getHttpServer())
      .post(`/triage/sessions/${sessionId}/advance`)
      .set('Authorization', patientHeader)
      .send({});
    expect(advanced.status).toBe(200);
    expect(advanced.body.currentNodeId).toBe('temp');

    const advanceAtQuestion = await request(app.getHttpServer())
      .post(`/triage/sessions/${sessionId}/advance`)
      .set('Authorization', patientHeader)
      .send({});
    expect(advanceAtQuestion.status).toBe(409);
  });
});
