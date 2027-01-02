import type { ConsultationStatus } from '@doctoroncall/contracts';

/**
 * Consultation lifecycle (FR-CON-05) as pure transitions:
 *
 *   open -> in_review -> awaiting_patient -> in_review -> resolved | referred | closed
 *   any active state -> cancelled
 *
 * Resolved/closed/cancelled are terminal for transitions and messaging;
 * referred accepts no further transitions but may still receive messages
 * in the migration path (its closure is the referral itself).
 */

export class ConsultationTransitionError extends Error {
  readonly code = 'invalid_transition' as const;
  readonly from: ConsultationStatus;
  readonly to: ConsultationStatus;

  constructor(from: ConsultationStatus, to: ConsultationStatus) {
    super(`Consultation cannot transition from "${from}" to "${to}"`);
    this.name = 'ConsultationTransitionError';
    this.from = from;
    this.to = to;
  }
}

const TRANSITIONS: Record<ConsultationStatus, readonly ConsultationStatus[]> = {
  open: ['in_review', 'cancelled'],
  in_review: ['awaiting_patient', 'resolved', 'referred', 'closed', 'cancelled'],
  awaiting_patient: ['in_review', 'resolved', 'referred', 'closed', 'cancelled'],
  resolved: [],
  referred: [],
  closed: [],
  cancelled: [],
};

const TERMINAL: ReadonlySet<ConsultationStatus> = new Set(['resolved', 'closed', 'cancelled']);

export function canTransitionConsultation(from: ConsultationStatus, to: ConsultationStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: ConsultationStatus, to: ConsultationStatus): void {
  if (!canTransitionConsultation(from, to)) {
    throw new ConsultationTransitionError(from, to);
  }
}

export function isTerminalConsultationStatus(status: ConsultationStatus): boolean {
  return TERMINAL.has(status);
}

/**
 * Automatic status movement when a message lands (FR-CON-02/05):
 * a patient reply reopens clinician review; the first clinician message
 * moves a fresh consultation into review. Everything else is unchanged.
 */
export function nextStatusAfterMessage(
  current: ConsultationStatus,
  senderRole: string,
): ConsultationStatus {
  if (current === 'awaiting_patient' && senderRole === 'patient') {
    return 'in_review';
  }
  if (current === 'open' && senderRole !== 'patient') {
    return 'in_review';
  }
  return current;
}
