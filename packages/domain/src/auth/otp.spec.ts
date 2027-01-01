import { describe, expect, it } from 'vitest';
import { evaluateOtpRequestQuota, issueOtp, verifyOtp } from './otp.js';

const digest = (code: string): string =>
  `d${code.split('').reduce((sum, ch) => sum + ch.charCodeAt(0), 0)}`;
const NOW = 1_000_000;

/**
 * FR-AUTH-02: OTPs expire after 10 minutes, are single-use, and are rate-limited.
 * The plaintext code must never be stored on the challenge - only its digest.
 */
describe('FR-AUTH-02 OTP lifecycle', () => {
  it('issues a challenge storing only the digest, valid for 10 minutes', () => {
    const { challenge, code } = issueOtp({
      phone: '08033456789',
      code: '042069',
      digest,
      nowMs: NOW,
    });
    expect(code).toBe('042069');
    expect(challenge.phone).toBe('+2348033456789');
    expect(challenge.digest).toBe(digest('042069'));
    expect(challenge.digest).not.toBe(code);
    expect(challenge.expiresAtMs).toBe(NOW + 600_000);
    expect(challenge.attempts).toBe(0);
    expect(Object.values(challenge)).not.toContain(code);
  });

  it('accepts the correct code once and then reports it consumed', () => {
    const { challenge } = issueOtp({ phone: '+2348033456789', code: '042069', digest, nowMs: NOW });
    const first = verifyOtp(challenge, '042069', digest, NOW + 1_000);
    expect(first.status).toBe('ok');
    expect(first.challenge.consumed).toBe(true);

    const second = verifyOtp(first.challenge, '042069', digest, NOW + 2_000);
    expect(second.status).toBe('consumed');
  });

  it('rejects the correct code at and after expiry', () => {
    const { challenge } = issueOtp({ phone: '+2348033456789', code: '042069', digest, nowMs: NOW });
    expect(verifyOtp(challenge, '042069', digest, NOW + 600_000).status).toBe('expired');
    expect(verifyOtp(challenge, '042069', digest, NOW + 600_001).status).toBe('expired');
  });

  it('counts wrong attempts and locks the challenge at 5', () => {
    let { challenge } = issueOtp({ phone: '+2348033456789', code: '042069', digest, nowMs: NOW });
    for (let attempt = 1; attempt <= 4; attempt++) {
      const result = verifyOtp(challenge, '999999', digest, NOW + attempt);
      expect(result.status).toBe('wrong_code');
      challenge = result.challenge;
      expect(challenge.attempts).toBe(attempt);
    }
    const fifth = verifyOtp(challenge, '999999', digest, NOW + 5);
    expect(fifth.status).toBe('locked');
    expect(fifth.challenge.invalidated).toBe(true);

    // Even the correct code no longer works once locked.
    expect(verifyOtp(fifth.challenge, '042069', digest, NOW + 6).status).toBe('invalidated');
  });

  it('does not mutate the challenge it was given', () => {
    const { challenge } = issueOtp({ phone: '+2348033456789', code: '042069', digest, nowMs: NOW });
    verifyOtp(challenge, '999999', digest, NOW + 1);
    expect(challenge.attempts).toBe(0);
    expect(challenge.consumed).toBe(false);
  });

  it('enforces the per-phone hourly request quota', () => {
    const hour = 3_600_000;
    const requests = [NOW - 3_000, NOW - 2_000, NOW - 1_000, NOW - 500, NOW - 100];
    const quota = evaluateOtpRequestQuota(requests, NOW, { windowMs: hour, maxRequests: 5 });
    expect(quota.allowed).toBe(false);
    expect(quota.retryAtMs).toBe(NOW - 3_000 + hour);
    expect(quota.remaining).toBe(0);

    const under = evaluateOtpRequestQuota(requests.slice(0, 4), NOW, {
      windowMs: hour,
      maxRequests: 5,
    });
    expect(under).toEqual({ allowed: true, retryAtMs: null, remaining: 1 });

    const stale = evaluateOtpRequestQuota([NOW - hour - 1], NOW, {
      windowMs: hour,
      maxRequests: 5,
    });
    expect(stale.allowed).toBe(true);
  });
});
