import type {
  SyncChange,
  SyncEntityType,
  SyncOperation,
  SyncPullResponse,
  SyncPushResponse,
} from '@doctoroncall/contracts';
import { describe, expect, it } from 'vitest';
import {
  InMemoryCursorStore,
  SyncClient,
  SyncProtocolError,
  type LocalEntityApplier,
  type SyncTransport,
} from './client.js';
import { createOperation } from './operations.js';
import { Outbox } from './outbox.js';

let sequence = 0;
function nextId(): string {
  sequence += 1;
  return `018f3c9e-7a1b-7c2d-8e3f-0011223344${String(sequence).padStart(2, '0')}`;
}

function makeOp(entityType: SyncEntityType = 'patient', entityId = 'pat_1'): SyncOperation {
  return createOperation(
    {
      deviceId: 'dev_1',
      entityType,
      entityId,
      op: 'create',
      baseVersion: 0,
      payload: { fullName: 'Adaeze Obi' },
      clientTimestamp: '2026-12-20T09:15:00.000Z',
    },
    nextId,
  );
}

class FakeApplier implements LocalEntityApplier {
  readonly changes: SyncChange[] = [];
  readonly serverEntities: Array<{ entityType: string; entityId: string; entity: unknown }> = [];
  failOnEntityId: string | null = null;

  applyChange(change: SyncChange): void {
    if (this.failOnEntityId === change.entityId) {
      throw new Error(`local apply failed for ${change.entityId}`);
    }
    this.changes.push(change);
  }

  applyServerEntity(
    entityType: SyncEntityType,
    entityId: string,
    entity: Record<string, unknown>,
  ): void {
    this.serverEntities.push({ entityType, entityId, entity });
  }
}

class FakeTransport implements SyncTransport {
  pushCalls: SyncOperation[][] = [];
  pullCalls: Array<{ cursor: number; limit: number }> = [];
  pushHandler: (ops: SyncOperation[]) => SyncPushResponse = (ops) => ({
    results: ops.map((o) => ({ opId: o.opId, status: 'applied' as const })),
    serverCursor: 0,
  });
  pullHandler: (cursor: number, limit: number) => SyncPullResponse = () => ({
    changes: [],
    nextCursor: 0,
    hasMore: false,
  });

  async push(request: { operations: SyncOperation[] }): Promise<SyncPushResponse> {
    this.pushCalls.push([...request.operations]);
    return this.pushHandler(request.operations);
  }

  async pull(request: { cursor: number; limit: number }): Promise<SyncPullResponse> {
    this.pullCalls.push({ cursor: request.cursor, limit: request.limit });
    return this.pullHandler(request.cursor, request.limit);
  }
}

function change(serverVersion: number, entityId = 'pat_1'): SyncChange {
  return {
    serverVersion,
    entityType: 'patient',
    entityId,
    op: 'update',
    version: serverVersion,
    tombstone: false,
    payload: { fullName: 'Adaeze Obi' },
  };
}

/**
 * FR-SYNC-02..06: push applies/conflicts/rejects per-op without loss; pull advances
 * the cursor only after the whole batch applies locally.
 */
describe('FR-SYNC sync client', () => {
  it('queues operations idempotently in the outbox', () => {
    const outbox = new Outbox();
    const op = makeOp();
    expect(outbox.enqueue(op)).toBe(true);
    expect(outbox.enqueue(op)).toBe(false);
    expect(outbox.size).toBe(1);
    expect(outbox.remove([op.opId])).toBe(1);
    expect(outbox.size).toBe(0);
  });

  it('pushes applied operations and applies returned server entities locally', async () => {
    const transport = new FakeTransport();
    const applier = new FakeApplier();
    transport.pushHandler = (ops) => ({
      results: ops.map((o) => ({
        opId: o.opId,
        status: 'applied' as const,
        serverEntity: { id: o.entityId, version: 1 },
      })),
      serverCursor: 7,
    });
    const client = new SyncClient({ deviceId: 'dev_1', transport, applier });
    client.queueOperation(makeOp());
    client.queueOperation(makeOp());

    const summary = await client.syncPush();
    expect(summary).toMatchObject({ sent: 2, applied: 2, conflicts: 0, rejected: 0, remaining: 0 });
    expect(applier.serverEntities).toHaveLength(2);
  });

  it('preserves conflicts with their entity policy instead of dropping them', async () => {
    const transport = new FakeTransport();
    const applier = new FakeApplier();
    const patientOp = makeOp('patient');
    const messageOp = makeOp('message', 'msg_1');
    transport.pushHandler = (ops) => ({
      results: ops.map((o) => ({
        opId: o.opId,
        status: 'conflict' as const,
        serverEntity: { id: o.entityId, version: 3 },
      })),
      serverCursor: 7,
    });
    const client = new SyncClient({ deviceId: 'dev_1', transport, applier });
    client.queueOperation(patientOp);
    client.queueOperation(messageOp);

    const summary = await client.syncPush();
    expect(summary.conflicts).toBe(2);
    expect(summary.remaining).toBe(0);
    const conflicts = client.listConflicts();
    expect(conflicts).toHaveLength(2);
    expect(conflicts.find((c) => c.operation.opId === patientOp.opId)?.policy).toBe('field_merge');
    expect(conflicts.find((c) => c.operation.opId === messageOp.opId)?.policy).toBe('append_merge');
    expect(applier.serverEntities).toHaveLength(2);
  });

  it('dead-letters rejected operations with the server error code', async () => {
    const transport = new FakeTransport();
    transport.pushHandler = (ops) => ({
      results: ops.map((o) => ({
        opId: o.opId,
        status: 'rejected' as const,
        errorCode: 'VALIDATION',
        message: 'fullName is required',
      })),
      serverCursor: 0,
    });
    const client = new SyncClient({ deviceId: 'dev_1', transport, applier: new FakeApplier() });
    client.queueOperation(makeOp());

    await client.syncPush();
    expect(client.listDeadLetters()[0]).toMatchObject({ errorCode: 'VALIDATION' });
    expect(client.listConflicts()).toEqual([]);
  });

  it('keeps unacknowledged operations pending for retry', async () => {
    const transport = new FakeTransport();
    const first = makeOp();
    const second = makeOp();
    let call = 0;
    transport.pushHandler = (ops) => {
      call += 1;
      return {
        results:
          call === 1
            ? [{ opId: first.opId, status: 'applied' as const }]
            : ops.map((o) => ({ opId: o.opId, status: 'applied' as const })),
        serverCursor: 0,
      };
    };
    const client = new SyncClient({ deviceId: 'dev_1', transport, applier: new FakeApplier() });
    client.queueOperation(first);
    client.queueOperation(second);

    const firstSummary = await client.syncPush();
    expect(firstSummary.remaining).toBe(1);
    await client.syncPush();
    expect(transport.pushCalls[1]?.map((o) => o.opId)).toEqual([second.opId]);
  });

  it('does not call the transport when the outbox is empty', async () => {
    const transport = new FakeTransport();
    const client = new SyncClient({ deviceId: 'dev_1', transport, applier: new FakeApplier() });
    await expect(client.syncPush()).resolves.toMatchObject({ sent: 0, applied: 0 });
    expect(transport.pushCalls).toEqual([]);
  });

  it('respects the low-bandwidth profile batch size on push', async () => {
    const transport = new FakeTransport();
    const client = new SyncClient({
      deviceId: 'dev_1',
      transport,
      applier: new FakeApplier(),
      profile: 'low',
    });
    for (let i = 0; i < 15; i++) client.queueOperation(makeOp());
    const summary = await client.syncPush();
    expect(summary.sent).toBe(10);
    expect(summary.remaining).toBe(5);
  });

  it('pulls in pages, applies in order and advances the cursor per batch', async () => {
    const transport = new FakeTransport();
    const applier = new FakeApplier();
    transport.pullHandler = (cursor) =>
      cursor === 0
        ? { changes: [change(1), change(2)], nextCursor: 2, hasMore: true }
        : { changes: [change(3)], nextCursor: 3, hasMore: false };
    const client = new SyncClient({ deviceId: 'dev_1', transport, applier });

    const summary = await client.syncPull();
    expect(summary).toEqual({ applied: 3, cursor: 3, batches: 2 });
    expect(applier.changes.map((c) => c.serverVersion)).toEqual([1, 2, 3]);
    expect(transport.pullCalls[1]).toEqual({ cursor: 2, limit: 100 });
  });

  it('does not advance the cursor when a batch fails to apply locally', async () => {
    const transport = new FakeTransport();
    const applier = new FakeApplier();
    applier.failOnEntityId = 'pat_bad';
    transport.pullHandler = () => ({
      changes: [change(1, 'pat_ok'), change(2, 'pat_bad')],
      nextCursor: 2,
      hasMore: false,
    });
    const client = new SyncClient({ deviceId: 'dev_1', transport, applier });

    await expect(client.syncPull()).rejects.toThrow(/local apply failed/);
    expect(client.getCursor()).toBe(0);
  });

  it('rejects out-of-order or regressing change feeds without advancing', async () => {
    const transport = new FakeTransport();
    transport.pullHandler = () => ({
      changes: [change(5), change(5)],
      nextCursor: 5,
      hasMore: false,
    });
    const client = new SyncClient({ deviceId: 'dev_1', transport, applier: new FakeApplier() });
    await expect(client.syncPull()).rejects.toBeInstanceOf(SyncProtocolError);
    expect(client.getCursor()).toBe(0);
  });

  it('syncNow pushes then pulls', async () => {
    const transport = new FakeTransport();
    transport.pullHandler = () => ({ changes: [change(1)], nextCursor: 1, hasMore: false });
    const client = new SyncClient({ deviceId: 'dev_1', transport, applier: new FakeApplier() });
    client.queueOperation(makeOp());
    const summary = await client.syncNow();
    expect(summary.push.applied).toBe(1);
    expect(summary.pull.applied).toBe(1);
    expect(client.getCursor()).toBe(1);
  });

  it('exposes an initialisable cursor store for bootstrap/resync', () => {
    const store = new InMemoryCursorStore(41);
    expect(store.get()).toBe(41);
    const client = new SyncClient({
      deviceId: 'dev_1',
      transport: new FakeTransport(),
      applier: new FakeApplier(),
      cursorStore: store,
    });
    expect(client.getCursor()).toBe(41);
  });
});
