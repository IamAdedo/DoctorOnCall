import { z } from 'zod';
import { urgencySchema } from './triage.js';

/**
 * Consultation contracts (FR-CON-01..07): creation, async messages, signed
 * SOAP notes, lifecycle transitions and clinician assignment.
 */

export const consultationStatusSchema = z.enum([
  'open',
  'in_review',
  'awaiting_patient',
  'resolved',
  'referred',
  'closed',
  'cancelled',
]);
export type ConsultationStatus = z.infer<typeof consultationStatusSchema>;

export const createConsultationRequestSchema = z
  .object({
    patientId: z.string().min(1).optional(),
    triageSessionId: z.string().min(1).optional(),
    chiefComplaint: z.string().trim().min(1).max(2000).optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (!input.patientId && !input.triageSessionId) {
      ctx.addIssue({
        code: 'custom',
        path: ['patientId'],
        message: 'Either patientId or triageSessionId is required',
      });
    }
  });
export type CreateConsultationRequest = z.infer<typeof createConsultationRequestSchema>;

export const consultationMessageCreateSchema = z
  .object({
    body: z.string().trim().min(1).max(5000),
  })
  .strict();
export type ConsultationMessageCreate = z.infer<typeof consultationMessageCreateSchema>;

const noteField = z.string().trim().min(1).max(5000).optional();

export const consultationNoteCreateSchema = z
  .object({
    subjective: noteField,
    objective: noteField,
    assessment: noteField,
    plan: noteField,
  })
  .strict()
  .superRefine((note, ctx) => {
    const present = [note.subjective, note.objective, note.assessment, note.plan].some(
      (value) => value !== undefined,
    );
    if (!present) {
      ctx.addIssue({
        code: 'custom',
        message: 'At least one SOAP field must be present',
      });
    }
  });
export type ConsultationNoteCreate = z.infer<typeof consultationNoteCreateSchema>;

export const transitionConsultationRequestSchema = z
  .object({ status: consultationStatusSchema })
  .strict();
export type TransitionConsultationRequest = z.infer<
  typeof transitionConsultationRequestSchema
>;

export const assignConsultationRequestSchema = z
  .object({ clinicianId: z.string().min(1) })
  .strict();
export type AssignConsultationRequest = z.infer<typeof assignConsultationRequestSchema>;

const consultationFields = {
  id: z.string().min(1),
  patientId: z.string().nullable(),
  triageSessionId: z.string().nullable(),
  clinicianId: z.string().nullable(),
  status: consultationStatusSchema,
  urgency: urgencySchema,
  chiefComplaint: z.string().nullable(),
  channel: z.string().min(1),
  messageCount: z.number().int().nonnegative(),
  firstResponseAt: z.string().datetime().nullable(),
  closedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
};

export const consultationResponseSchema = z.object(consultationFields).strict();
export type ConsultationResponse = z.infer<typeof consultationResponseSchema>;

export const consultationMessageResponseSchema = z
  .object({
    id: z.string().min(1),
    consultationId: z.string().min(1),
    senderUserId: z.string().nullable(),
    senderRole: z.string().min(1),
    body: z.string(),
    createdAt: z.string().datetime(),
  })
  .strict();
export type ConsultationMessageResponse = z.infer<typeof consultationMessageResponseSchema>;

export const consultationNoteResponseSchema = z
  .object({
    id: z.string().min(1),
    consultationId: z.string().min(1),
    clinicianId: z.string().min(1),
    subjective: z.string().nullable(),
    objective: z.string().nullable(),
    assessment: z.string().nullable(),
    plan: z.string().nullable(),
    signedAt: z.string().datetime(),
  })
  .strict();
export type ConsultationNoteResponse = z.infer<typeof consultationNoteResponseSchema>;

export const consultationDetailSchema = z
  .object({
    ...consultationFields,
    messages: z.array(consultationMessageResponseSchema),
    notes: z.array(consultationNoteResponseSchema),
  })
  .strict();
export type ConsultationDetail = z.infer<typeof consultationDetailSchema>;
