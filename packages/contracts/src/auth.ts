import { z } from 'zod';

/**
 * Identity & session contracts (FR-AUTH-01..09).
 *
 * Phones travel in canonical E.164 form; converting national formats
 * (e.g. Nigerian `0801...`) is the domain layer's job (`normalizePhone`).
 */

export const phoneNumberSchema = z
  .string()
  .regex(/^\+[1-9]\d{7,14}$/, 'phone must be canonical E.164 (e.g. +2348012345678)');
export type PhoneNumber = z.infer<typeof phoneNumberSchema>;

export const otpCodeSchema = z.string().regex(/^\d{6}$/, 'OTP code must be exactly 6 digits');
export type OtpCode = z.infer<typeof otpCodeSchema>;

export const roleSchema = z.enum([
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
]);
export type Role = z.infer<typeof roleSchema>;

export const otpRequestSchema = z.object({ phone: phoneNumberSchema }).strict();
export type OtpRequest = z.infer<typeof otpRequestSchema>;

export const otpVerifySchema = z
  .object({ phone: phoneNumberSchema, code: otpCodeSchema })
  .strict();
export type OtpVerifyRequest = z.infer<typeof otpVerifySchema>;

export const staffLoginSchema = z
  .object({
    phone: phoneNumberSchema,
    password: z.string().min(8).max(128),
  })
  .strict();
export type StaffLoginRequest = z.infer<typeof staffLoginSchema>;

export const refreshTokenRequestSchema = z
  .object({ refreshToken: z.string().min(1) })
  .strict();
export type RefreshTokenRequest = z.infer<typeof refreshTokenRequestSchema>;

export const authSessionSchema = z
  .object({
    accessToken: z.string().min(1),
    refreshToken: z.string().min(1),
    expiresInSeconds: z.number().int().positive(),
    userId: z.string().min(1),
    role: roleSchema,
  })
  .strict();
export type AuthSession = z.infer<typeof authSessionSchema>;
