import { createOperation } from '../operations.js';
import { describe, expect, it } from 'vitest';
import { InMemorySyncServer } from './in-memory-server.js';
import { createSimDevices, SimDevice } from './harness.js';

/**
 * PRD 10.7 invariants, deterministic scenarios:
 * convergence, no-loss, idempotent replay, conflict visibility, tombstone safety,
 * monotonic cursors, pagination.
 */
describe('sync simulation - deterministic invariants', () => {
  it('concurrent creates converge to the first-pushed winner; the loser is preserved as a conflict', async () => {
    const server = new InMemorySyncServer();
    const [a, b] = createSimDevices(server);

    await a.execute({ entity: 0, kind: 'create', name: 'Adaeze Obi', syncAfter: false });
    await b.execute({ entity: 0, kind: 'create', name: 'Adaeze O.', syncAfter: false });
    await a.syncNow();
    await b.syncNow();
    await a.syncNow();

    expect(b.mirror.snapshot()).toEqual(server.snapshot());
    expect(a.mirror.snapshot()).toEqual(server.snapshot());
    expect(server.snapshot()[0]?.[1].data['fullName']).toBe('Adaeze Obi');
    expect(b.client.listConflicts()).toHaveLength(1);
    expect(a.client.listConflicts()).toEqual([]);
  });

  it('a stale update after a delete does not resurrect the entity (tombstone safety)', async () => {
    const server = new InMemorySyncServer();
    const [a, b] = createSimDevices(server);

    await a.execute({ entity: 0, kind: 'create', name: 'Adaeze Obi', syncAfter: true });
    await b.syncNow();
    await a.execute({ entity: 0, kind: 'delete', name: '', syncAfter: true });
    // B is stale: still sees the patient and edits offline.
    await b.execute({ entity: 0, kind: 'update', name: 'Adaeze Obi-Chukwu', syncAfter: false });
    await b.syncNow();
    await a.syncNow();

    const snapshot = server.snapshot();
    expect(snapshot).toHaveLength(1);
    expect(snapshot[0]?.[1].deleted).toBe(true);
    expect(b.mirror.snapshot()).toEqual(snapshot);
    expect(a.mirror.snapshot()).toEqual(snapshot);
    expect(b.client.listConflicts().length).toBeGreaterThanOrEqual(1);
  });

  it('replaying the same push batch is idempotent server-side (no double-apply)', async () => {
    const server = new InMemorySyncServer();
    const op = createOperation(
      {
        deviceId: 'dev_a',
        entityType: 'patient',
        entityId: 'pat_0',
        op: 'create',
        baseVersion: 0,
        payload: { fullName: 'Adaeze Obi' },
        clientTimestamp: '2026-12-20T09:15:00.000Z',
      },
      () => '018f3c9e-7a1b-7c2d-8e3f-000000000001',
    );

    const first = await server.push({ deviceId: 'dev_a', operations: [op] });
    const second = await server.push({ deviceId: 'dev_a', operations: [op] });

    expect(first.results[0]?.status).toBe('applied');
    expect(second.results[0]?.status).toBe('applied');
    expect(server.stats.processedOps).toBe(1);
    expect(server.stats.applied).toBe(1);

    const pull = await server.pull({ deviceId: 'dev_a', cursor: 0, limit: 100 });
    expect(pull.changes).toHaveLength(1);
  });

  it('pulls large backlogs across small pages without skipping changes', async () => {
    const server = new InMemorySyncServer();
    const [a] = createSimDevices(server);
    const b = new SimDevice('dev_b', server, { pullBatchSize: 3 });

    for (let entity = 0; entity < 7; entity++) {
      await a.execute({ entity, kind: 'create', name: `Patient ${entity}`, syncAfter: false });
    }
    await a.syncNow();
    await b.syncNow();

    expect(b.mirror.snapshot()).toEqual(server.snapshot());
    expect(b.getCursor()).toBe(7);
    const cursors = b.cursorHistory;
    expect(cursors).toEqual([...cursors].sort((x, y) => x - y));
  });
});
