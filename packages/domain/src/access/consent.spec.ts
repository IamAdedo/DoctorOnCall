import { describe, expect, it } from 'vitest';
import {
  ConsentError,
  evaluateConsent,
  grantConsent,
  hasChannelConsent,
  withdrawConsent,
  type ConsentRecord,
} from './consent.js';

const NOW = 1_700_000_000_000;

function grant(purpose: ConsentRecord['purpose'], atMs = NOW): ConsentRecord {
  return grantConsent({
    id: `c_${purpose}_${atMs}`,
    patientId: 'pat_1',
    purpose,
    version: 'v3',
    language: 'ha',
    actorId: 'user_1',
    recordedAtMs: atMs,
  });
}

/**
 * FR-AUTH-07: consent is captured per purpose (treatment, per-channel messaging,
 * privacy notice) with version/language/actor, and can be withdrawn.
 */
describe('FR-AUTH-07 consent ledger', () => {
  it('records a granted consent with its full provenance', () => {
    const record = grant('treatment');
    expect(record).toMatchObject({
      granted: true,
      purpose: 'treatment',
      version: 'v3',
      language: 'ha',
      actorId: 'user_1',
      withdrawnAtMs: null,
    });
  });

  it('treats the latest record per purpose as authoritative', () => {
    const granted = grant('channel_whatsapp', NOW);
    const withdrawn = withdrawConsent(granted, NOW + 1_000);
    expect(evaluateConsent([granted], 'channel_whatsapp').active).toBe(true);
    expect(evaluateConsent([granted, withdrawn], 'channel_whatsapp').active).toBe(false);
    // A later re-grant (new version) reactivates.
    const regranted = grantConsent({
      ...grant('channel_whatsapp', NOW + 2_000),
      id: 'c_new',
      recordedAtMs: NOW + 2_000,
    });
    expect(evaluateConsent([granted, withdrawn, regranted], 'channel_whatsapp').active).toBe(true);
  });

  it('reports inactive when no record exists for the purpose', () => {
    const result = evaluateConsent([], 'treatment');
    expect(result).toEqual({ active: false, latest: null });
  });

  it('withdrawal is immutable and cannot be repeated', () => {
    const granted = grant('treatment');
    const withdrawn = withdrawConsent(granted, NOW + 5);
    expect(granted.withdrawnAtMs).toBeNull();
    expect(withdrawn.granted).toBe(false);
    expect(withdrawn.withdrawnAtMs).toBe(NOW + 5);
    expect(() => withdrawConsent(withdrawn, NOW + 6)).toThrow(ConsentError);
  });

  it('maps messaging channels to their consent purposes', () => {
    const records = [grant('channel_whatsapp'), grant('treatment')];
    expect(hasChannelConsent(records, 'whatsapp')).toBe(true);
    expect(hasChannelConsent(records, 'telegram')).toBe(false);
    expect(hasChannelConsent(records, 'sms')).toBe(false);
  });

  it('rejects empty version, language or actor', () => {
    const base = {
      id: 'c1',
      patientId: 'pat_1',
      purpose: 'treatment' as const,
      version: 'v1',
      language: 'en',
      actorId: 'user_1',
      recordedAtMs: NOW,
    };
    expect(() => grantConsent({ ...base, version: '' })).toThrow(ConsentError);
    expect(() => grantConsent({ ...base, language: ' ' })).toThrow(ConsentError);
    expect(() => grantConsent({ ...base, actorId: '' })).toThrow(ConsentError);
  });
});
