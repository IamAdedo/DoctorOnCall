import type { ConsultationStatus, Urgency } from '@doctoroncall/contracts';
import { URGENCY_ORDER } from '../triage/engine.js';

/**
 * Clinician queue ordering (FR-CON-03): highest urgency first (emergency
 * red-flags pinned to the top), oldest first within an urgency level, id as a
 * stable final tiebreak. Terminal consultations never appear in the queue.
 */

export interface QueueItem {
  readonly id: string;
  readonly urgency: Urgency;
  readonly status: ConsultationStatus | string;
  readonly createdAtMs: number;
}

export const ACTIVE_QUEUE_STATUSES: readonly string[] = [
  'open',
  'in_review',
  'awaiting_patient',
];

export function compareQueueItems(a: QueueItem, b: QueueItem): number {
  const byUrgency = URGENCY_ORDER[b.urgency] - URGENCY_ORDER[a.urgency];
  if (byUrgency !== 0) return byUrgency;
  if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function sortConsultationQueue<T extends QueueItem>(items: readonly T[]): T[] {
  return items
    .filter((item) => ACTIVE_QUEUE_STATUSES.includes(item.status))
    .slice()
    .sort(compareQueueItems);
}
