import { describe, expect, it } from 'vitest';
import {
  assertTransition,
  canTransitionConsultation,
  ConsultationTransitionError,
  isTerminalConsultationStatus,
  nextStatusAfterMessage,
} from './lifecycle.js';

/**
 * FR-CON-05: open -> in_review -> awaiting_patient -> resolved | referred |
 * closed | cancelled, with terminal states accepting no transitions.
 */
describe('FR-CON-05 consultation lifecycle', () => {
  it('allows the happy path through the states', () => {
    expect(canTransitionConsultation('open', 'in_review')).toBe(true);
    expect(canTransitionConsultation('in_review', 'awaiting_patient')).toBe(true);
    expect(canTransitionConsultation('awaiting_patient', 'in_review')).toBe(true);
    expect(canTransitionConsultation('in_review', 'resolved')).toBe(true);
    expect(canTransitionConsultation('awaiting_patient', 'referred')).toBe(true);
    expect(() => assertTransition('open', 'in_review')).not.toThrow();
  });

  it('allows cancellation from any active state', () => {
    for (const from of ['open', 'in_review', 'awaiting_patient'] as const) {
      expect(canTransitionConsultation(from, 'cancelled')).toBe(true);
    }
  });

  it('rejects skipping review and any exit from terminal states', () => {
    expect(canTransitionConsultation('open', 'closed')).toBe(false);
    expect(canTransitionConsultation('open', 'resolved')).toBe(false);
    for (const terminal of ['resolved', 'referred', 'closed', 'cancelled'] as const) {
      expect(canTransitionConsultation(terminal, 'in_review')).toBe(false);
      expect(canTransitionConsultation(terminal, 'open')).toBe(false);
    }
    expect(() => assertTransition('open', 'closed')).toThrow(ConsultationTransitionError);
    expect(() => assertTransition('open', 'open')).toThrow(ConsultationTransitionError);
  });

  it('identifies terminal states for messaging closure', () => {
    expect(isTerminalConsultationStatus('resolved')).toBe(true);
    expect(isTerminalConsultationStatus('closed')).toBe(true);
    expect(isTerminalConsultationStatus('cancelled')).toBe(true);
    expect(isTerminalConsultationStatus('referred')).toBe(false);
    expect(isTerminalConsultationStatus('open')).toBe(false);
  });

  it('moves awaiting_patient back to in_review when the patient replies', () => {
    expect(nextStatusAfterMessage('awaiting_patient', 'patient')).toBe('in_review');
    expect(nextStatusAfterMessage('awaiting_patient', 'clinician')).toBe('awaiting_patient');
  });

  it('moves open to in_review on the first clinician message only', () => {
    expect(nextStatusAfterMessage('open', 'clinician')).toBe('in_review');
    expect(nextStatusAfterMessage('open', 'patient')).toBe('open');
    expect(nextStatusAfterMessage('in_review', 'patient')).toBe('in_review');
  });
});
