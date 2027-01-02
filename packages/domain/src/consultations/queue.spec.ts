import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { URGENCY_ORDER } from '../triage/engine.js';
import { sortConsultationQueue, type QueueItem } from './queue.js';

/**
 * FR-CON-03: the clinician queue is ordered by urgency (emergency first),
 * then oldest-first within an urgency level. Terminal items never queue.
 */
describe('FR-CON-03 consultation queue ordering', () => {
  const item = (id: string, urgency: QueueItem['urgency'], createdAtMs: number, status = 'open'): QueueItem => ({
    id,
    urgency,
    status,
    createdAtMs,
  });

  it('orders emergency first, then by arrival time', () => {
    const sorted = sortConsultationQueue([
      item('routine-old', 'routine', 100),
      item('emergency-new', 'emergency', 500),
      item('emergency-old', 'emergency', 200),
      item('urgent-mid', 'urgent', 300),
    ]);
    expect(sorted.map((i) => i.id)).toEqual([
      'emergency-old',
      'emergency-new',
      'urgent-mid',
      'routine-old',
    ]);
  });

  it('excludes terminal consultations from the queue', () => {
    const sorted = sortConsultationQueue([
      item('done', 'emergency', 100, 'resolved'),
      item('alive', 'routine', 200, 'open'),
      item('closed', 'emergency', 150, 'closed'),
      item('referred', 'urgent', 120, 'referred'),
    ]);
    expect(sorted.map((i) => i.id)).toEqual(['alive']);
  });

  it('is deterministic for equal urgency and arrival (id tiebreak) and does not mutate input', () => {
    const input = [item('b', 'urgent', 100), item('a', 'urgent', 100)];
    const sorted = sortConsultationQueue(input);
    expect(sorted.map((i) => i.id)).toEqual(['a', 'b']);
    expect(input.map((i) => i.id)).toEqual(['b', 'a']);
  });

  it('satisfies ordering invariants for any generated queue (property)', () => {
    const itemArb = fc.record({
      id: fc.nat({ max: 100_000 }).map((n) => `c_${n}`),
      urgency: fc.constantFrom('self_care', 'routine', 'semi_urgent', 'urgent', 'emergency'),
      status: fc.constantFrom('open', 'in_review', 'awaiting_patient', 'resolved', 'closed'),
      createdAtMs: fc.nat({ max: 1_000_000 }),
    });
    fc.assert(
      fc.property(fc.array(itemArb, { maxLength: 40 }), (items) => {
        const sorted = sortConsultationQueue(items);
        const active = new Set(['open', 'in_review', 'awaiting_patient']);
        expect(sorted.every((i) => active.has(i.status))).toBe(true);
        expect(sorted).toHaveLength(items.filter((i) => active.has(i.status)).length);
        for (let i = 1; i < sorted.length; i++) {
          const prev = sorted[i - 1]!;
          const curr = sorted[i]!;
          expect(URGENCY_ORDER[prev.urgency]).toBeGreaterThanOrEqual(URGENCY_ORDER[curr.urgency]);
          if (prev.urgency === curr.urgency) {
            expect(prev.createdAtMs).toBeLessThanOrEqual(curr.createdAtMs);
          }
        }
      }),
      { seed: 5, numRuns: 200 },
    );
  });
});
