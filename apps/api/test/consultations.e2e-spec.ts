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

const CLINICIAN_PHONE = '+2349000000002';
const SYSADMIN_PHONE = '+2349000000001';
const PASSWORD = 'correct-horse-battery-staple';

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
      next: { default: 'end-routine' },
      redFlagAnswers: ['true'],
      escalateToOutcomeId: 'emergency-care',
    },
    { id: 'end-routine', type: 'outcome', outcomeId: 'routine-care' },
  ],
  outcomes: [
    {
      id: 'emergency-care',
      urgency: 'emergency',
      adviceKey: 'advice.emergency',
      referralRequired: true,
    },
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
    'fever.prompt': 'Do you have a fever?',
    'advice.emergency': 'Seek emergency care now.',
    'advice.routine': 'Routine care is appropriate.',
  },
};

/**
 * FR-CON-01..07 against real Postgres: creation (manual + from triage),
 * queue ordering, messaging transitions, signed notes, lifecycle guards.
 */
describe('FR-CON consultations API (Postgres integration)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let container: StartedPostgreSqlContainer;
  let clinicianHeader = '';
  let sysadminHeader = '';
  let patientHeader = '';
  let clinicianUserId = '';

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
    await prisma.$executeRaw`TRUNCATE "ConsultationNote", "ConsultationMessage", "Consultation", "TriageAnswer", "TriageSession", "TriageTemplateVersion", "RefreshToken", "OtpChallenge", "User" RESTART IDENTITY CASCADE`;

    const clinician = await prisma.user.create({
      data: {
        phone: CLINICIAN_PHONE,
        role: 'clinician',
        displayName: 'Dr Test',
        passwordHash: await argon2.hash(PASSWORD),
      },
    });
    clinicianUserId = clinician.id;
    await prisma.user.create({
      data: {
        phone: SYSADMIN_PHONE,
        role: 'sysadmin',
        displayName: 'Platform Admin',
        passwordHash: await argon2.hash(PASSWORD),
      },
    });

    const clinicianLogin = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ phone: CLINICIAN_PHONE, password: PASSWORD });
    clinicianHeader = `Bearer ${clinicianLogin.body.accessToken}`;
    const sysadminLogin = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ phone: SYSADMIN_PHONE, password: PASSWORD });
    sysadminHeader = `Bearer ${sysadminLogin.body.accessToken}`;

    const phone = '+2348033456789';
    const requested = await request(app.getHttpServer()).post('/auth/otp/request').send({ phone });
    const verified = await request(app.getHttpServer())
      .post('/auth/otp/verify')
      .send({ phone, code: requested.body.devCode });
    patientHeader = `Bearer ${verified.body.accessToken}`;
  });

  async function createConsultation(body: Record<string, unknown>, header = patientHeader) {
    return request(app.getHttpServer())
      .post('/consultations')
      .set('Authorization', header)
      .send(body);
  }

  async function getConsultation(id: string, header = clinicianHeader) {
    return request(app.getHttpServer()).get(`/consultations/${id}`).set('Authorization', header);
  }

  async function publishFebrileTemplate(): Promise<void> {
    const res = await request(app.getHttpServer())
      .post('/triage/templates')
      .set('Authorization', sysadminHeader)
      .send({ template: febrileTemplate, catalogs: febrileCatalogs, requiredLocales: ['en'] });
    expect(res.status).toBe(201);
  }

  async function completedTriageSession(fever: boolean): Promise<string> {
    await publishFebrileTemplate();
    const started = await request(app.getHttpServer())
      .post('/triage/sessions')
      .set('Authorization', patientHeader)
      .send({ templateId: 'adult-febrile', patientId: 'pat_9' });
    const sessionId = started.body.id as string;
    await request(app.getHttpServer())
      .post(`/triage/sessions/${sessionId}/answers`)
      .set('Authorization', patientHeader)
      .send({ value: fever });
    return sessionId;
  }

  it('creates a manual consultation and validates the create body', async () => {
    const res = await createConsultation({
      patientId: 'pat_1',
      chiefComplaint: 'Fever for 2 days',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      patientId: 'pat_1',
      status: 'open',
      urgency: 'routine',
      messageCount: 0,
    });

    expect((await createConsultation({})).status).toBe(400);
    const anonymous = await request(app.getHttpServer())
      .post('/consultations')
      .send({ patientId: 'pat_1' });
    expect(anonymous.status).toBe(401);
  });

  it('inherits patient and effective urgency from a triage session', async () => {
    const sessionId = await completedTriageSession(true);
    const res = await createConsultation({ triageSessionId: sessionId });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      patientId: 'pat_9',
      triageSessionId: sessionId,
      urgency: 'emergency',
      status: 'open',
    });
  });

  it('orders the queue by urgency and drops resolved consultations', async () => {
    const routine = await createConsultation({ patientId: 'pat_1' });
    const sessionId = await completedTriageSession(true);
    const emergency = await createConsultation({ triageSessionId: sessionId });

    const queue = await request(app.getHttpServer())
      .get('/consultations/queue')
      .set('Authorization', clinicianHeader);
    expect(queue.status).toBe(200);
    expect(queue.body.consultations.map((c: any) => c.id)).toEqual([
      emergency.body.id,
      routine.body.id,
    ]);

    await request(app.getHttpServer())
      .post(`/consultations/${emergency.body.id}/transition`)
      .set('Authorization', clinicianHeader)
      .send({ status: 'in_review' });
    await request(app.getHttpServer())
      .post(`/consultations/${emergency.body.id}/transition`)
      .set('Authorization', clinicianHeader)
      .send({ status: 'resolved' });

    const afterResolve = await request(app.getHttpServer())
      .get('/consultations/queue')
      .set('Authorization', clinicianHeader);
    expect(afterResolve.body.consultations.map((c: any) => c.id)).toEqual([routine.body.id]);
  });

  it('drives status from messages: clinician first reply, then patient reply reopens review', async () => {
    const created = await createConsultation({ patientId: 'pat_1' });
    const id = created.body.id as string;

    const patientMessage = await request(app.getHttpServer())
      .post(`/consultations/${id}/messages`)
      .set('Authorization', patientHeader)
      .send({ body: 'I have had fever since yesterday' });
    expect(patientMessage.status).toBe(201);
    expect((await getConsultation(id)).body.status).toBe('open');

    await request(app.getHttpServer())
      .post(`/consultations/${id}/messages`)
      .set('Authorization', clinicianHeader)
      .send({ body: 'Please take paracetamol and rest' });
    const afterClinician = await getConsultation(id);
    expect(afterClinician.body.status).toBe('in_review');
    expect(afterClinician.body.firstResponseAt).toBeTruthy();

    await request(app.getHttpServer())
      .post(`/consultations/${id}/transition`)
      .set('Authorization', clinicianHeader)
      .send({ status: 'awaiting_patient' });
    await request(app.getHttpServer())
      .post(`/consultations/${id}/messages`)
      .set('Authorization', patientHeader)
      .send({ body: 'Thank you, feeling better' });
    const afterPatient = await getConsultation(id);
    expect(afterPatient.body.status).toBe('in_review');
    expect(afterPatient.body.messageCount).toBe(3);
  });

  it('records signed clinician notes and forbids patient notes', async () => {
    const created = await createConsultation({ patientId: 'pat_1' });
    const id = created.body.id as string;

    const patientNote = await request(app.getHttpServer())
      .post(`/consultations/${id}/notes`)
      .set('Authorization', patientHeader)
      .send({ assessment: 'I think it is malaria' });
    expect(patientNote.status).toBe(403);

    const note = await request(app.getHttpServer())
      .post(`/consultations/${id}/notes`)
      .set('Authorization', clinicianHeader)
      .send({ subjective: 'Fever 2 days', assessment: 'Likely malaria', plan: 'ACT + RDT' });
    expect(note.status).toBe(201);
    expect(note.body).toMatchObject({
      clinicianId: clinicianUserId,
      assessment: 'Likely malaria',
      subjective: 'Fever 2 days',
    });

    const detail = await getConsultation(id);
    expect(detail.body.notes).toHaveLength(1);
    expect(detail.body.status).toBe('in_review');
  });

  it('enforces lifecycle transitions and closed-consultation messaging', async () => {
    const created = await createConsultation({ patientId: 'pat_1' });
    const id = created.body.id as string;

    const skip = await request(app.getHttpServer())
      .post(`/consultations/${id}/transition`)
      .set('Authorization', clinicianHeader)
      .send({ status: 'closed' });
    expect(skip.status).toBe(409);
    expect(skip.body.code).toBe('invalid_transition');

    await request(app.getHttpServer())
      .post(`/consultations/${id}/transition`)
      .set('Authorization', clinicianHeader)
      .send({ status: 'in_review' });
    await request(app.getHttpServer())
      .post(`/consultations/${id}/transition`)
      .set('Authorization', clinicianHeader)
      .send({ status: 'resolved' });

    const lateMessage = await request(app.getHttpServer())
      .post(`/consultations/${id}/messages`)
      .set('Authorization', clinicianHeader)
      .send({ body: 'Are you still there?' });
    expect(lateMessage.status).toBe(409);
  });

  it('assigns a clinician and 404s unknown consultations', async () => {
    const created = await createConsultation({ patientId: 'pat_1' });
    const id = created.body.id as string;

    const assigned = await request(app.getHttpServer())
      .post(`/consultations/${id}/assign`)
      .set('Authorization', clinicianHeader)
      .send({ clinicianId: clinicianUserId });
    expect(assigned.status).toBe(200);
    expect(assigned.body.clinicianId).toBe(clinicianUserId);

    expect((await getConsultation('missing-id')).status).toBe(404);
  });
});
