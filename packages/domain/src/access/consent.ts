/**
 * Consent ledger (FR-AUTH-07) as pure transitions over immutable records.
 *
 * One record per capture event. The *latest* record for a purpose is authoritative:
 * a withdrawal supersedes an earlier grant, and a later re-grant supersedes the
 * withdrawal. Every record retains its notice/template version, language and actor,
 * which is what makes consent auditable under NDPA.
 */

export type ConsentPurpose =
  | 'treatment'
  | 'privacy_notice'
  | 'channel_whatsapp'
  | 'channel_telegram'
  | 'channel_sms';

export type MessagingChannel = 'whatsapp' | 'telegram' | 'sms';

export interface ConsentRecord {
  readonly id: string;
  readonly patientId: string;
  readonly purpose: ConsentPurpose;
  readonly granted: boolean;
  /** Version of the notice/text the patient agreed (or withdrew) under. */
  readonly version: string;
  readonly language: string;
  readonly actorId: string;
  readonly recordedAtMs: number;
  readonly withdrawnAtMs: number | null;
}

export interface GrantConsentInput {
  readonly id: string;
  readonly patientId: string;
  readonly purpose: ConsentPurpose;
  readonly version: string;
  readonly language: string;
  readonly actorId: string;
  readonly recordedAtMs: number;
}

export class ConsentError extends Error {
  readonly code: 'invalid_input' | 'already_withdrawn' | 'already_inactive';

  constructor(code: ConsentError['code'], message: string) {
    super(message);
    this.name = 'ConsentError';
    this.code = code;
  }
}

function requireNonBlank(value: string, field: string): void {
  if (value.trim() === '') {
    throw new ConsentError('invalid_input', `Consent ${field} must not be blank`);
  }
}

export function grantConsent(input: GrantConsentInput): ConsentRecord {
  requireNonBlank(input.id, 'id');
  requireNonBlank(input.patientId, 'patientId');
  requireNonBlank(input.version, 'version');
  requireNonBlank(input.language, 'language');
  requireNonBlank(input.actorId, 'actorId');
  if (!Number.isFinite(input.recordedAtMs) || input.recordedAtMs < 0) {
    throw new ConsentError('invalid_input', 'Consent recordedAtMs must be a non-negative finite number');
  }
  return { ...input, granted: true, withdrawnAtMs: null };
}

export function withdrawConsent(record: ConsentRecord, nowMs: number): ConsentRecord {
  if (!Number.isFinite(nowMs) || nowMs < 0) {
    throw new ConsentError('invalid_input', 'Withdrawal timestamp must be a non-negative finite number');
  }
  if (!record.granted || record.withdrawnAtMs !== null) {
    throw new ConsentError(
      'already_withdrawn',
      `Consent "${record.id}" (${record.purpose}) has already been withdrawn`,
    );
  }
  return { ...record, granted: false, withdrawnAtMs: nowMs };
}

export function evaluateConsent(
  records: readonly ConsentRecord[],
  purpose: ConsentPurpose,
): { active: boolean; latest: ConsentRecord | null } {
  let latest: ConsentRecord | null = null;
  for (const record of records) {
    if (record.purpose !== purpose) continue;
    // Array order breaks ties: a later append wins at equal timestamps,
    // matching ledger append semantics.
    if (latest === null || record.recordedAtMs >= latest.recordedAtMs) {
      latest = record;
    }
  }
  return {
    active: latest !== null && latest.granted && latest.withdrawnAtMs === null,
    latest,
  };
}

const CHANNEL_PURPOSE: Record<MessagingChannel, ConsentPurpose> = {
  whatsapp: 'channel_whatsapp',
  telegram: 'channel_telegram',
  sms: 'channel_sms',
};

export function hasChannelConsent(
  records: readonly ConsentRecord[],
  channel: MessagingChannel,
): boolean {
  return evaluateConsent(records, CHANNEL_PURPOSE[channel]).active;
}
