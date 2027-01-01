import {
  syncOperationSchema,
  type SyncEntityType,
  type SyncOpKind,
  type SyncOperation,
} from '@doctoroncall/contracts';

/** Current wire schema version emitted by this client. */
export const CURRENT_SCHEMA_VERSION = 1;

export interface CreateOperationInput {
  readonly deviceId: string;
  readonly entityType: SyncEntityType;
  readonly entityId: string;
  readonly op: SyncOpKind;
  readonly action?: string;
  readonly baseVersion: number;
  readonly payload: Record<string, unknown>;
  readonly clientTimestamp: string;
  readonly schemaVersion?: number;
}

/**
 * Builds a validated operation envelope (FR-SYNC-02). The id generator is injected
 * (UUIDv7 in production, deterministic in tests); malformed envelopes throw here,
 * before they can enter the outbox.
 */
export function createOperation(
  input: CreateOperationInput,
  generateId: () => string,
): SyncOperation {
  return syncOperationSchema.parse({
    opId: generateId(),
    deviceId: input.deviceId,
    entityType: input.entityType,
    entityId: input.entityId,
    op: input.op,
    ...(input.action !== undefined ? { action: input.action } : {}),
    baseVersion: input.baseVersion,
    payload: input.payload,
    clientTimestamp: input.clientTimestamp,
    schemaVersion: input.schemaVersion ?? CURRENT_SCHEMA_VERSION,
  });
}
