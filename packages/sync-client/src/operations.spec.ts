import { describe, expect, it } from 'vitest';
import { createOperation, CURRENT_SCHEMA_VERSION } from './operations.js';

const ID = '018f3c9e-7a1b-7c2d-8e3f-001122334455';

/**
 * FR-SYNC-02: operations carry client-generated idempotency keys, base versions
 * and a schema version; invalid envelopes never enter the outbox.
 */
describe('FR-SYNC-02 operation creation', () => {
  const base = {
    deviceId: 'dev_1',
    entityType: 'patient' as const,
    entityId: 'pat_1',
    op: 'create' as const,
    baseVersion: 0,
    payload: { fullName: 'Adaeze Obi' },
    clientTimestamp: '2026-12-20T09:15:00.000Z',
  };

  it('builds a validated operation with the injected id generator', () => {
    const operation = createOperation(base, () => ID);
    expect(operation.opId).toBe(ID);
    expect(operation.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
  });

  it('honours an explicit schema version', () => {
    expect(createOperation({ ...base, schemaVersion: 2 }, () => ID).schemaVersion).toBe(2);
  });

  it('rejects action operations without an action name', () => {
    expect(() => createOperation({ ...base, op: 'action' as const }, () => ID)).toThrow();
    expect(
      createOperation({ ...base, op: 'action' as const, action: 'triage.submit' }, () => ID).action,
    ).toBe('triage.submit');
  });

  it('rejects malformed envelopes at creation time', () => {
    expect(() => createOperation(base, () => 'not-a-uuid')).toThrow();
    expect(() =>
      createOperation({ ...base, entityType: 'spaceship' as never }, () => ID),
    ).toThrow();
  });
});
