import { describe, expect, it } from 'vitest';
import {
  consultationDetailSchema,
  consultationStatusSchema,
  createConsultationRequestSchema,
  consultationMessageCreateSchema,
  consultationNoteCreateSchema,
  assignConsultationRequestSchema,
  transitionConsultationRequestSchema,
} from './consultation.js';

/**
 * FR-CON-01..07: consultation creation, messaging, signed SOAP notes,
 * lifecycle transitions and assignment.
 */
describe('FR-CON contracts', () => {
  it('defines the consultation lifecycle statuses', () => {
    for (const status of ['open', 'in_review', 'awaiting_patient', 'resolved', 'referred', 'closed', 'cancelled']) {
      expect(consultationStatusSchema.safeParse(status).success).toBe(true);
    }
    expect(consultationStatusSchema.safeParse('pending').success).toBe(false);
  });

  it('requires a patient or a triage session to create a consultation', () => {
    expect(createConsultationRequestSchema.safeParse({ patientId: 'pat_1' }).success).toBe(true);
    expect(createConsultationRequestSchema.safeParse({ triageSessionId: 'session_1' }).success).toBe(true);
    expect(createConsultationRequestSchema.safeParse({}).success).toBe(false);
    expect(
      createConsultationRequestSchema.safeParse({ patientId: 'pat_1', chiefComplaint: 'Fever for 2 days' })
        .success,
    ).toBe(true);
  });

  it('validates message bodies', () => {
    expect(consultationMessageCreateSchema.safeParse({ body: 'Hello doctor' }).success).toBe(true);
    expect(consultationMessageCreateSchema.safeParse({ body: '   ' }).success).toBe(false);
    expect(consultationMessageCreateSchema.safeParse({ body: '' }).success).toBe(false);
  });

  it('validates signed notes: structured fields optional but at least one required', () => {
    expect(consultationNoteCreateSchema.safeParse({ assessment: 'Likely malaria' }).success).toBe(true);
    expect(
      consultationNoteCreateSchema.safeParse({
        subjective: 'Fever',
        objective: 'Temp 38.5',
        assessment: 'Viral',
        plan: 'Paracetamol',
      }).success,
    ).toBe(true);
    expect(consultationNoteCreateSchema.safeParse({}).success).toBe(false);
    expect(consultationNoteCreateSchema.safeParse({ subjective: '  ' }).success).toBe(false);
  });

  it('validates transition and assignment requests (strict)', () => {
    expect(transitionConsultationRequestSchema.safeParse({ status: 'closed' }).success).toBe(true);
    expect(transitionConsultationRequestSchema.safeParse({ status: 'pending' }).success).toBe(false);
    expect(assignConsultationRequestSchema.safeParse({ clinicianId: 'user_9' }).success).toBe(true);
    expect(assignConsultationRequestSchema.safeParse({ clinicianId: 'user_9', extra: 1 }).success).toBe(false);
  });

  it('describes a consultation detail with messages and notes', () => {
    const detail = {
      id: 'con_1',
      patientId: 'pat_1',
      triageSessionId: null,
      clinicianId: 'user_9',
      status: 'in_review',
      urgency: 'urgent',
      chiefComplaint: 'Fever',
      channel: 'api',
      messageCount: 1,
      firstResponseAt: '2027-01-02T10:00:00.000Z',
      closedAt: null,
      createdAt: '2027-01-02T09:00:00.000Z',
      updatedAt: '2027-01-02T10:00:00.000Z',
      messages: [
        { id: 'msg_1', consultationId: 'con_1', senderUserId: 'user_9', senderRole: 'clinician', body: 'Hello', createdAt: '2027-01-02T10:00:00.000Z' },
      ],
      notes: [
        { id: 'note_1', consultationId: 'con_1', clinicianId: 'user_9', subjective: null, objective: null, assessment: 'Likely malaria', plan: null, signedAt: '2027-01-02T10:05:00.000Z' },
      ],
    };
    expect(consultationDetailSchema.safeParse(detail).success).toBe(true);
  });
});
