import { z } from 'zod';
import { phoneNumberSchema } from './auth.js';

/**
 * Patient registry contracts (FR-PAT-01/03).
 * Phones arrive in canonical E.164 (domain normalisation happens before this boundary).
 * NIN is optional, stored encrypted and displayed masked by the API layer.
 */

export const ninSchema = z.string().regex(/^\d{11}$/, 'NIN must be exactly 11 digits');
export type Nin = z.infer<typeof ninSchema>;

export const sexSchema = z.enum(['female', 'male', 'other', 'unknown']);
export type Sex = z.infer<typeof sexSchema>;

export const patientCreateSchema = z
  .object({
    fullName: z.string().trim().min(1).max(120),
    phone: phoneNumberSchema,
    sex: sexSchema.optional(),
    dateOfBirth: z.string().date().optional(),
    ageEstimateYears: z.number().int().min(0).max(120).optional(),
    location: z.string().trim().min(1).max(200).optional(),
    language: z.string().trim().min(2).max(16),
    nin: ninSchema.optional(),
    /** Request-only: proceed despite a duplicate warning (FR-PAT-02). Never stored. */
    confirmDuplicate: z.boolean().optional(),
  })
  .strict();
export type PatientCreateInput = z.infer<typeof patientCreateSchema>;

export const patientSchema = z
  .object({
    id: z.string().min(1),
    fullName: z.string().min(1),
    phone: phoneNumberSchema,
    sex: sexSchema,
    dateOfBirth: z.string().date().nullable(),
    ageEstimateYears: z.number().int().min(0).max(120).nullable(),
    location: z.string().nullable(),
    language: z.string().min(2),
    createdAt: z.string().datetime(),
  })
  .strict();
export type Patient = z.infer<typeof patientSchema>;
