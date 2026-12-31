import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { answerQuestion, startTriageSession, URGENCY_ORDER } from './engine.js';
import { sampleTemplate } from './fixtures.js';

/**
 * FR-TRI-05 property tests over every reachable answer combination of the sample
 * template: a red-flag answer (fever=true or danger=bleeding) always yields an
 * emergency outcome, never a lower urgency, regardless of other answers.
 */
describe('FR-TRI-05 red-flag invariant (properties)', () => {
  const template = sampleTemplate();

  it('any red flag implies emergency; no red flag implies routine', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.constantFrom('bleeding', 'none'),
        (fever, danger) => {
          let session = startTriageSession(template);
          session = answerQuestion(template, session, fever);
          session = answerQuestion(template, session, danger);

          expect(session.status).toBe('completed');
          const hasRedFlag = fever === true || danger === 'bleeding';

          if (hasRedFlag) {
            expect(session.escalations.length).toBeGreaterThan(0);
            expect(session.outcome?.urgency).toBe('emergency');
          } else {
            expect(session.escalations).toEqual([]);
            expect(session.outcome?.urgency).toBe('routine');
          }

          // Monotonicity: the effective urgency is never below the base outcome urgency.
          const base = danger === 'bleeding' ? 'urgent' : 'routine';
          expect(session.outcome?.baseUrgency).toBe(base);
          expect(URGENCY_ORDER[session.outcome!.urgency]).toBeGreaterThanOrEqual(
            URGENCY_ORDER[base],
          );
        },
      ),
      { numRuns: 200, seed: 42 },
    );
  });

  it('the escalation is recorded at the moment the red flag is answered', () => {
    fc.assert(
      fc.property(fc.constantFrom('bleeding', 'none'), (danger) => {
        let session = startTriageSession(template);
        session = answerQuestion(template, session, true); // red flag on fever
        // Escalation exists before the session completes - the API layer creates
        // the urgent task from this, without waiting for remaining questions.
        expect(session.escalations).toHaveLength(1);
        expect(session.urgencyFloor).toBe('emergency');

        session = answerQuestion(template, session, danger);
        expect(session.outcome?.urgency).toBe('emergency');
      }),
      { numRuns: 200, seed: 7 },
    );
  });
});
