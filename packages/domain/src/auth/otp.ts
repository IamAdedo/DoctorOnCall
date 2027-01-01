import { normalizePhone } from './phone.js';

/**
 * Phone-OTP lifecycle (FR-AUTH-01/02) as pure transitions.
 *
 * Security rules enforced here:
 * - Only the *digest* of a code is stored on the challenge - never the plaintext.
 * - Codes expire after 10 minutes and are single-use.
 * - Five wrong attempts invalidate the challenge permanently.
 * - Hashing and code generation are injected: the domain stays deterministic
 *   and testable, the API layer supplies a real KDF (argon2/HMAC) in production.
 */

export const OTP_TTL_MS = 600_000;
export const OTP_MAX_ATTEMPTS = 5;

export class OtpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OtpError';
  }
}

export type OtpDigestFn = (code: string) => string;

export interface OtpChallenge {
  readonly phone: string;
  readonly digest: string;
  readonly issuedAtMs: number;
  readonly expiresAtMs: number;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly consumed: boolean;
  readonly invalidated: boolean;
}

export interface IssueOtpInput {
  readonly phone: string;
  readonly code: string;
  readonly digest: OtpDigestFn;
  readonly nowMs: number;
  readonly ttlMs?: number;
  readonly maxAttempts?: number;
  readonly defaultCountryCode?: string;
}

export function issueOtp(input: IssueOtpInput): { challenge: OtpChallenge; code: string } {
  if (!/^\d{6}$/.test(input.code)) {
    throw new OtpError('OTP code must be exactly 6 digits');
  }
  const challenge: OtpChallenge = {
    phone: normalizePhone(input.phone, input.defaultCountryCode),
    digest: input.digest(input.code),
    issuedAtMs: input.nowMs,
    expiresAtMs: input.nowMs + (input.ttlMs ?? OTP_TTL_MS),
    attempts: 0,
    maxAttempts: input.maxAttempts ?? OTP_MAX_ATTEMPTS,
    consumed: false,
    invalidated: false,
  };
  // The plaintext code is returned for the delivery layer (SMS/WhatsApp) only;
  // callers must not persist it.
  return { challenge, code: input.code };
}

export type OtpVerifyStatus = 'ok' | 'wrong_code' | 'locked' | 'expired' | 'consumed' | 'invalidated';

export function verifyOtp(
  challenge: OtpChallenge,
  code: string,
  digest: OtpDigestFn,
  nowMs: number,
): { status: OtpVerifyStatus; challenge: OtpChallenge } {
  if (challenge.consumed) {
    return { status: 'consumed', challenge };
  }
  if (challenge.invalidated) {
    return { status: 'invalidated', challenge };
  }
  if (nowMs >= challenge.expiresAtMs) {
    return { status: 'expired', challenge: { ...challenge, invalidated: true } };
  }
  if (digest(code) === challenge.digest) {
    return { status: 'ok', challenge: { ...challenge, consumed: true } };
  }
  const attempts = challenge.attempts + 1;
  if (attempts >= challenge.maxAttempts) {
    return {
      status: 'locked',
      challenge: { ...challenge, attempts, invalidated: true },
    };
  }
  return { status: 'wrong_code', challenge: { ...challenge, attempts } };
}

export interface OtpQuotaResult {
  readonly allowed: boolean;
  readonly retryAtMs: number | null;
  readonly remaining: number;
}

/** Sliding-window request quota per phone (FR-AUTH-02 rate limiting). */
export function evaluateOtpRequestQuota(
  requestTimestampsMs: readonly number[],
  nowMs: number,
  limits: { windowMs: number; maxRequests: number },
): OtpQuotaResult {
  const windowStart = nowMs - limits.windowMs;
  const inWindow = requestTimestampsMs
    .filter((t) => t > windowStart && t <= nowMs)
    .sort((a, b) => a - b);

  if (inWindow.length < limits.maxRequests) {
    return { allowed: true, retryAtMs: null, remaining: limits.maxRequests - inWindow.length };
  }
  const freesAt = inWindow[inWindow.length - limits.maxRequests]!;
  return { allowed: false, retryAtMs: freesAt + limits.windowMs, remaining: 0 };
}
