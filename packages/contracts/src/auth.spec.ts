import { describe, expect, it } from 'vitest';
import {
  authSessionSchema,
  otpRequestSchema,
  otpVerifySchema,
  refreshTokenRequestSchema,
  roleSchema,
  staffLoginSchema,
} from './auth.js';

/**
 * FR-AUTH-01..04: phone OTP requests, staff login, token refresh, session shape.
 * Phones are stored in canonical E.164 form (normalisation lives in the domain layer).
 */
describe('FR-AUTH contracts', () => {
  it('accepts a canonical Nigerian E.164 phone for an OTP request', () => {
    expect(otpRequestSchema.safeParse({ phone: '+2348012345678' }).success).toBe(true);
  });

  it.each(['08012345678', '+02348012345', '2348012345678', 'phone', ''])
    ('rejects non-canonical phone %s', (phone) => {
      expect(otpRequestSchema.safeParse({ phone }).success).toBe(false);
    });

  it('accepts a 6-digit OTP code and rejects anything else', () => {
    expect(otpVerifySchema.safeParse({ phone: '+2348012345678', code: '042069' }).success).toBe(true);
    expect(otpVerifySchema.safeParse({ phone: '+2348012345678', code: '42069' }).success).toBe(false);
    expect(otpVerifySchema.safeParse({ phone: '+2348012345678', code: '0420691' }).success).toBe(false);
    expect(otpVerifySchema.safeParse({ phone: '+2348012345678', code: 'abcdef' }).success).toBe(false);
  });

  it('requires a minimum-length staff password', () => {
    expect(staffLoginSchema.safeParse({ phone: '+2348012345678', password: 'short' }).success).toBe(
      false,
    );
    expect(
      staffLoginSchema.safeParse({ phone: '+2348012345678', password: 'correct-horse-battery' })
        .success,
    ).toBe(true);
  });

  it('accepts the defined role catalogue and rejects unknown roles', () => {
    for (const role of [
      'patient',
      'clinician',
      'clinic_admin',
      'program_admin',
      'lab_partner',
      'pharmacist',
      'finance',
      'support',
      'auditor',
      'sysadmin',
    ]) {
      expect(roleSchema.safeParse(role).success).toBe(true);
    }
    expect(roleSchema.safeParse('superuser').success).toBe(false);
  });

  it('requires a refresh token and describes a session response', () => {
    expect(refreshTokenRequestSchema.safeParse({ refreshToken: '' }).success).toBe(false);
    expect(refreshTokenRequestSchema.safeParse({ refreshToken: 'rt_abc' }).success).toBe(true);

    const session = {
      accessToken: 'at_abc',
      refreshToken: 'rt_abc',
      expiresInSeconds: 900,
      userId: 'user_1',
      role: 'clinician',
    };
    expect(authSessionSchema.safeParse(session).success).toBe(true);
    expect(authSessionSchema.safeParse({ ...session, expiresInSeconds: 0 }).success).toBe(false);
  });
});
