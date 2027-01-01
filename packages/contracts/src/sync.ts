import { z } from 'zod';

/**
 * Offline sync protocol contracts (FR-SYNC-01..08, PRD Section 10).
 *
 * Devices push operations with client-generated UUID idempotency keys and pull an
 * ordered, tombstoned change feed. The server is authoritative after sync; conflict
 * policies per entity are defined in `@doctoroncall/sync-client`.
 */

export const syncEntityTypeSchema = z.enum([
  'patient',
  'consent',
  'triage_session',
  'triage_answer',
  'consultation',
  'consultation_note',
  'message',
  'attachment',
  'appointment',
  'queue_entry',
  'prescription',
  'referral',
  'lab_order',
  'lab_result',
  'pharmacy_order',
]);
export type SyncEntityType = z.infer<typeof syncEntityTypeSchema>;

export const syncOpKindSchema = z.enum(['create', 'update', 'delete', 'action']);
export type SyncOpKind = z.infer<typeof syncOpKindSchema>;

const payloadSchema = z.record(z.string(), z.unknown());

export const syncOperationSchema = z
  .object({
    /** Client-generated UUID - the idempotency key for exactly-once application. */
    opId: z.uuid(),
    deviceId: z.string().min(1),
    entityType: syncEntityTypeSchema,
    entityId: z.string().min(1),
    op: syncOpKindSchema,
    /** Required when op is `action` (e.g. `consultation.sign`, `triage.submit`). */
    action: z.string().min(1).optional(),
    /** Server version the client based this edit on (0 for creates). */
    baseVersion: z.number().int().nonnegative(),
    payload: payloadSchema,
    clientTimestamp: z.string().datetime(),
    schemaVersion: z.number().int().positive(),
  })
  .strict()
  .superRefine((operation, ctx) => {
    if (operation.op === 'action' && !operation.action) {
      ctx.addIssue({
        code: 'custom',
        path: ['action'],
        message: 'action operations require an action name',
      });
    }
  });
export type SyncOperation = z.infer<typeof syncOperationSchema>;

export const syncPushRequestSchema = z
  .object({
    deviceId: z.string().min(1),
    operations: z.array(syncOperationSchema).min(1),
  })
  .strict();
export type SyncPushRequest = z.infer<typeof syncPushRequestSchema>;

export const syncOpResultSchema = z
  .object({
    opId: z.uuid(),
    status: z.enum(['applied', 'conflict', 'rejected']),
    serverEntity: payloadSchema.optional(),
    errorCode: z.string().min(1).optional(),
    message: z.string().optional(),
  })
  .strict();
export type SyncOpResult = z.infer<typeof syncOpResultSchema>;

export const syncPushResponseSchema = z
  .object({
    results: z.array(syncOpResultSchema),
    serverCursor: z.number().int().nonnegative(),
  })
  .strict();
export type SyncPushResponse = z.infer<typeof syncPushResponseSchema>;

export const syncChangeSchema = z
  .object({
    serverVersion: z.number().int().positive(),
    entityType: syncEntityTypeSchema,
    entityId: z.string().min(1),
    op: syncOpKindSchema,
    /** Entity version after this change (increments monotonically per entity). */
    version: z.number().int().nonnegative(),
    tombstone: z.boolean(),
    payload: payloadSchema.optional(),
  })
  .strict();
export type SyncChange = z.infer<typeof syncChangeSchema>;

export const syncPullResponseSchema = z
  .object({
    changes: z.array(syncChangeSchema),
    nextCursor: z.number().int().nonnegative(),
    hasMore: z.boolean(),
  })
  .strict();
export type SyncPullResponse = z.infer<typeof syncPullResponseSchema>;

export const syncAckRequestSchema = z
  .object({
    deviceId: z.string().min(1),
    appliedThroughCursor: z.number().int().nonnegative(),
  })
  .strict();
export type SyncAckRequest = z.infer<typeof syncAckRequestSchema>;
