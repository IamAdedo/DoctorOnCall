import type { SyncEntityType } from '@doctoroncall/contracts';

/**
 * Per-entity conflict policies (FR-SYNC-04, PRD 10.5).
 *
 * - `append_merge`: clinical content is append-only; concurrent writes never overwrite.
 * - `server_wins`: the server entity is canonical; the local op is preserved in the
 *   client's conflict log for human review.
 * - `field_merge`: demographics merge field-by-field with server authority for identifiers.
 * - `draft_client_wins`: unsent drafts stay local until submitted (no server entity yet).
 */
export type ConflictPolicy = 'append_merge' | 'server_wins' | 'field_merge' | 'draft_client_wins';

export const CONFLICT_POLICIES: Record<SyncEntityType, ConflictPolicy> = {
  patient: 'field_merge',
  consent: 'append_merge',
  triage_session: 'server_wins',
  triage_answer: 'append_merge',
  consultation: 'server_wins',
  consultation_note: 'server_wins',
  message: 'append_merge',
  attachment: 'append_merge',
  appointment: 'server_wins',
  queue_entry: 'server_wins',
  prescription: 'server_wins',
  referral: 'server_wins',
  lab_order: 'server_wins',
  lab_result: 'server_wins',
  pharmacy_order: 'server_wins',
};

export function conflictPolicyFor(entityType: SyncEntityType): ConflictPolicy {
  return CONFLICT_POLICIES[entityType];
}
