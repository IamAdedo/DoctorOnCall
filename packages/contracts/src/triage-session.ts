import { z } from 'zod';
import { answerValueSchema, triageTemplateSchema, urgencySchema } from './triage.js';

/**
 * Triage publishing and session lifecycle contracts (FR-TRI-03/04/06/08).
 * Session answers are typed values (boolean | string | number | string[]);
 * the domain engine validates them against the pinned template version.
 */

export const publishTriageTemplateRequestSchema = z
  .object({
    template: triageTemplateSchema,
    catalogs: z.record(z.string(), z.record(z.string(), z.string())),
    requiredLocales: z.array(z.string().min(1)).min(1),
  })
  .strict();
export type PublishTriageTemplateRequest = z.infer<typeof publishTriageTemplateRequestSchema>;

export const publishTriageTemplateResponseSchema = z
  .object({
    templateId: z.string().min(1),
    version: z.number().int().positive(),
    status: z.literal('published'),
  })
  .strict();
export type PublishTriageTemplateResponse = z.infer<
  typeof publishTriageTemplateResponseSchema
>;

export const startTriageSessionRequestSchema = z
  .object({
    patientId: z.string().min(1).optional(),
    templateId: z.string().min(1),
    templateVersion: z.number().int().positive().optional(),
  })
  .strict();
export type StartTriageSessionRequest = z.infer<typeof startTriageSessionRequestSchema>;

export const answerTriageRequestSchema = z
  .object({ value: answerValueSchema })
  .strict();
export type AnswerTriageRequest = z.infer<typeof answerTriageRequestSchema>;

export const triageOutcomeResultSchema = z
  .object({
    outcomeId: z.string().min(1),
    urgency: urgencySchema,
    baseUrgency: urgencySchema,
    adviceKey: z.string().min(1),
    referralRequired: z.boolean(),
    escalated: z.boolean(),
  })
  .strict();
export type TriageOutcomeResult = z.infer<typeof triageOutcomeResultSchema>;

const sessionFields = {
  id: z.string().min(1),
  patientId: z.string().nullable(),
  templateId: z.string().min(1),
  templateVersion: z.number().int().positive(),
  status: z.enum(['in_progress', 'completed']),
  currentNodeId: z.string().min(1),
  urgencyFloor: urgencySchema.nullable(),
  answerCount: z.number().int().nonnegative(),
  outcome: triageOutcomeResultSchema.nullable(),
};

export const triageSessionResponseSchema = z.object(sessionFields).strict();
export type TriageSessionResponse = z.infer<typeof triageSessionResponseSchema>;

export const triageAnswerRecordSchema = z
  .object({
    nodeId: z.string().min(1),
    value: answerValueSchema,
    sequence: z.number().int().nonnegative(),
  })
  .strict();
export type TriageAnswerRecord = z.infer<typeof triageAnswerRecordSchema>;

export const triageSessionDetailSchema = z
  .object({
    ...sessionFields,
    answers: z.array(triageAnswerRecordSchema),
  })
  .strict();
export type TriageSessionDetail = z.infer<typeof triageSessionDetailSchema>;
