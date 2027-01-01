import { describe, expect, it } from 'vitest';
import {
  syncAckRequestSchema,
  syncChangeSchema,
  syncOperationSchema,
  syncPullResponseSchema,
  syncPushRequestSchema,
  syncPushResponseSchema,
} from './sync.js';

/**
 * FR-SYNC-02/03: operation envelope, push results, ordered pull changes with tombstones.
 * opId is the idempotency key (client-generated UUID).
 */
describe('FR-SYNC contracts', () => {
  const op = {
    opId: '018f3c9e-7a1b-7c2d-8e3f-001122334455',
    deviceId: 'dev_clinic_tablet_1',
    entityType: 'patient',
    entityId: 'pat_1',
    op: 'create',
    baseVersion: 0,
    payload: { fullName: 'Adaeze Obi', phone: '+2348033456789' },
    clientTimestamp: '2026-12-20T09:15:00.000Z',
    schemaVersion: 1,
  };

  it('accepts a well-formed create operation', () => {
    expect(syncOperationSchema.safeParse(op).success).toBe(true);
  });

  it('rejects a missing or malformed opId', () => {
    const { opId: _drop, ...withoutId } = op;
    expect(syncOperationSchema.safeParse(withoutId).success).toBe(false);
    expect(syncOperationSchema.safeParse({ ...op, opId: 'not-a-uuid' }).success).toBe(false);
  });

  it('requires an action name for action operations', () => {
    expect(syncOperationSchema.safeParse({ ...op, op: 'action' }).success).toBe(false);
    expect(
      syncOperationSchema.safeParse({ ...op, op: 'action', action: 'consultation.sign' }).success,
    ).toBe(true);
  });

  it('rejects unknown entity types and negative base versions', () => {
    expect(syncOperationSchema.safeParse({ ...op, entityType: 'spaceship' }).success).toBe(false);
    expect(syncOperationSchema.safeParse({ ...op, baseVersion: -1 }).success).toBe(false);
  });

  it('describes push requests and per-op results', () => {
    expect(syncPushRequestSchema.safeParse({ deviceId: 'd1', operations: [op] }).success).toBe(true);
    expect(syncPushRequestSchema.safeParse({ deviceId: 'd1', operations: [] }).success).toBe(false);

    const response = {
      results: [
        { opId: op.opId, status: 'applied', serverEntity: { id: 'pat_1', version: 1 } },
        { opId: '018f3c9e-7a1b-7c2d-8e3f-001122334466', status: 'conflict' },
        { opId: '018f3c9e-7a1b-7c2d-8e3f-001122334477', status: 'rejected', errorCode: 'VALIDATION' },
      ],
      serverCursor: 42,
    };
    expect(syncPushResponseSchema.safeParse(response).success).toBe(true);
  });

  it('describes ordered pull changes, including tombstones without payload', () => {
    const pull = {
      changes: [
        {
          serverVersion: 41,
          entityType: 'patient',
          entityId: 'pat_1',
          op: 'update',
          version: 4,
          tombstone: false,
          payload: { fullName: 'Adaeze Obi' },
        },
        {
          serverVersion: 42,
          entityType: 'patient',
          entityId: 'pat_2',
          op: 'delete',
          version: 2,
          tombstone: true,
        },
      ],
      nextCursor: 42,
      hasMore: false,
    };
    expect(syncPullResponseSchema.safeParse(pull).success).toBe(true);
    expect(syncChangeSchema.safeParse({ ...pull.changes[0], serverVersion: 0 }).success).toBe(false);
    expect(syncAckRequestSchema.safeParse({ deviceId: 'd1', appliedThroughCursor: 42 }).success).toBe(true);
    expect(syncAckRequestSchema.safeParse({ deviceId: 'd1', appliedThroughCursor: -1 }).success).toBe(false);
  });
});
