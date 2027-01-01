import { describe, expect, it } from 'vitest';
import { ninSchema, patientCreateSchema, patientSchema } from './patient.js';

/**
 * FR-PAT-01: minimum patient fields. FR-PAT-03: optional NIN (11 digits) linking.
 */
describe('FR-PAT contracts', () => {
  const minimal = {
    fullName: 'Adaeze Obi',
    phone: '+2348033456789',
    language: 'en',
  };

  it('accepts a minimal registration', () => {
    expect(patientCreateSchema.safeParse(minimal).success).toBe(true);
  });

  it('accepts optional clinical-demographic fields', () => {
    expect(
      patientCreateSchema.safeParse({
        ...minimal,
        sex: 'female',
        dateOfBirth: '1994-05-01',
        location: 'Enugu',
        nin: '12345678901',
      }).success,
    ).toBe(true);
  });

  it('accepts an age estimate instead of a birth date', () => {
    expect(patientCreateSchema.safeParse({ ...minimal, ageEstimateYears: 30 }).success).toBe(true);
    expect(patientCreateSchema.safeParse({ ...minimal, ageEstimateYears: 121 }).success).toBe(false);
    expect(patientCreateSchema.safeParse({ ...minimal, ageEstimateYears: -1 }).success).toBe(false);
  });

  it('rejects a non-canonical phone and a malformed NIN', () => {
    expect(patientCreateSchema.safeParse({ ...minimal, phone: '08033456789' }).success).toBe(false);
    expect(patientCreateSchema.safeParse({ ...minimal, nin: '1234567890' }).success).toBe(false);
    expect(patientCreateSchema.safeParse({ ...minimal, nin: '1234567890a' }).success).toBe(false);
    expect(ninSchema.safeParse('12345678901').success).toBe(true);
  });

  it('accepts the request-only confirmDuplicate flag', () => {
    expect(patientCreateSchema.safeParse({ ...minimal, confirmDuplicate: true }).success).toBe(true);
  });

  it('rejects unknown fields and describes a stored patient', () => {
    expect(patientCreateSchema.safeParse({ ...minimal, bloodGroup: 'O+' }).success).toBe(false);
    expect(
      patientSchema.safeParse({
        id: 'pat_1',
        ...minimal,
        sex: 'female',
        dateOfBirth: null,
        ageEstimateYears: null,
        location: null,
        createdAt: '2026-12-20T09:00:00.000Z',
      }).success,
    ).toBe(true);
  });
});
