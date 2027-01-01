import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { InMemorySyncServer } from './in-memory-server.js';
import { createSimDevices, runScenario, type SimCommand } from './harness.js';

const commandArb: fc.Arbitrary<SimCommand> = fc.record({
  entity: fc.nat({ max: 2 }),
  kind: fc.constantFrom('create', 'update', 'delete'),
  name: fc.constantFrom('Adaeze Obi', 'Musa Bello', 'Funke Adeyemi', 'Chidi Okafor'),
  syncAfter: fc.boolean(),
});

/**
 * PRD 10.7 property invariants over randomized multi-device scenarios with
 * offline periods and concurrent edits:
 * convergence, no-loss, gapless ordered feed, monotonic cursors, conflict visibility.
 */
describe('sync simulation - randomized invariants (properties)', () => {
  it('two offline-capable devices always converge with no lost or skipped changes', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(commandArb, { maxLength: 12 }),
        fc.array(commandArb, { maxLength: 12 }),
        async (commandsA, commandsB) => {
          const server = new InMemorySyncServer();
          const [a, b] = createSimDevices(server);

          await runScenario([a, b], commandsA, commandsB);

          // Convergence: both mirrors equal the server, tombstones included.
          expect(a.mirror.snapshot()).toEqual(server.snapshot());
          expect(b.mirror.snapshot()).toEqual(server.snapshot());

          // Gapless ordered feed: serverVersions are exactly 1..N.
          const pull = await server.pull({ deviceId: 'dev_a', cursor: 0, limit: 1000 });
          expect(pull.changes.map((c) => c.serverVersion)).toEqual(
            pull.changes.map((_, i) => i + 1),
          );

          // No loss / exactly-once: one changelog entry per first-time applied op.
          expect(pull.changes.length).toBe(server.stats.applied);

          // Conflict visibility: every server-side conflict/rejection was preserved
          // in some device's conflict log or dead letters.
          const surfaced =
            a.client.listConflicts().length +
            b.client.listConflicts().length +
            a.client.listDeadLetters().length +
            b.client.listDeadLetters().length;
          expect(surfaced).toBe(server.stats.conflicts + server.stats.rejected);

          // Monotonic cursors, ending at the head of the feed.
          for (const device of [a, b]) {
            const history = device.cursorHistory;
            expect(history).toEqual([...history].sort((x, y) => x - y));
            expect(device.getCursor()).toBe(pull.changes.length);
          }
        },
      ),
      { seed: 42, numRuns: 120 },
    );
  });
});
