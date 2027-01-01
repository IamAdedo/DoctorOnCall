import { z } from 'zod';

/**
 * Triage template authoring contract (FR-TRI-01).
 *
 * This module defines the *shape* of a template. Graph semantics (reachability,
 * termination, red-flag escalation targets, translations) are validated by the
 * domain layer (`@doctoroncall/domain` triage validation, FR-TRI-02).
 */

export const urgencySchema = z.enum([
  'self_care',
  'routine',
  'semi_urgent',
  'urgent',
  'emergency',
]);
export type Urgency = z.infer<typeof urgencySchema>;

export const answerTypeSchema = z.enum(['boolean', 'single', 'multi', 'number']);
export type AnswerType = z.infer<typeof answerTypeSchema>;

/** A single answer value as submitted by a patient or frontline worker. */
export const answerValueSchema = z.union([
  z.boolean(),
  z.string(),
  z.number(),
  z.array(z.string()),
]);
export type AnswerValue = z.infer<typeof answerValueSchema>;

const idSchema = z.string().min(1);

export const triageOptionSchema = z
  .object({
    value: idSchema,
    labelKey: idSchema,
  })
  .strict();
export type TriageOption = z.infer<typeof triageOptionSchema>;

export const triageNextSchema = z
  .object({
    /** Node id to go to when no branch matches. */
    default: idSchema,
    /** Serialized answer -> node id. Only for boolean/single questions. */
    byAnswer: z.record(z.string(), idSchema).optional(),
  })
  .strict();
export type TriageNext = z.infer<typeof triageNextSchema>;

const questionNodeSchema = z
  .object({
    id: idSchema,
    type: z.literal('question'),
    promptKey: idSchema,
    answerType: answerTypeSchema,
    options: z.array(triageOptionSchema).min(1).optional(),
    next: triageNextSchema,
    /** Serialized answers that trigger a red-flag escalation. */
    redFlagAnswers: z.array(z.string()).optional(),
    /** Outcome a red flag escalates to (required when redFlagAnswers is present). */
    escalateToOutcomeId: idSchema.optional(),
    /** Bounds for `number` questions. */
    min: z.number().optional(),
    max: z.number().optional(),
  })
  .strict()
  .superRefine((node, ctx) => {
    if (
      (node.answerType === 'single' || node.answerType === 'multi') &&
      (node.options === undefined || node.options.length === 0)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['options'],
        message: `${node.answerType} questions require options`,
      });
    }
    if (node.redFlagAnswers !== undefined && node.redFlagAnswers.length > 0 && !node.escalateToOutcomeId) {
      ctx.addIssue({
        code: 'custom',
        path: ['escalateToOutcomeId'],
        message: 'redFlagAnswers require escalateToOutcomeId',
      });
    }
    if (node.min !== undefined && node.max !== undefined && node.min > node.max) {
      ctx.addIssue({
        code: 'custom',
        path: ['min'],
        message: 'min must be less than or equal to max',
      });
    }
  });

const infoNodeSchema = z
  .object({
    id: idSchema,
    type: z.literal('info'),
    promptKey: idSchema,
    next: idSchema,
  })
  .strict();

const outcomeNodeSchema = z
  .object({
    id: idSchema,
    type: z.literal('outcome'),
    outcomeId: idSchema,
  })
  .strict();

export const triageNodeSchema = z.discriminatedUnion('type', [
  questionNodeSchema,
  infoNodeSchema,
  outcomeNodeSchema,
]);
export type TriageNode = z.infer<typeof triageNodeSchema>;
export type QuestionNode = z.infer<typeof questionNodeSchema>;
export type InfoNode = z.infer<typeof infoNodeSchema>;
export type OutcomeNode = z.infer<typeof outcomeNodeSchema>;

export const triageOutcomeSchema = z
  .object({
    id: idSchema,
    urgency: urgencySchema,
    adviceKey: idSchema,
    referralRequired: z.boolean(),
    actions: z.array(idSchema).optional(),
  })
  .strict();
export type TriageOutcome = z.infer<typeof triageOutcomeSchema>;

export const triageTemplateStatusSchema = z.enum(['draft', 'published', 'retired']);
export type TriageTemplateStatus = z.infer<typeof triageTemplateStatusSchema>;

export const triageTemplateSchema = z
  .object({
    id: idSchema,
    name: idSchema,
    version: z.number().int().positive(),
    status: triageTemplateStatusSchema.default('draft'),
    defaultLocale: z.string().min(2),
    entryNodeId: idSchema,
    nodes: z.array(triageNodeSchema).min(1),
    outcomes: z.array(triageOutcomeSchema).min(1),
  })
  .strict();
export type TriageTemplate = z.infer<typeof triageTemplateSchema>;
