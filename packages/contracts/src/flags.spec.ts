import { describe, expect, it } from 'vitest';
import { featureFlagOverrideSchema, featureFlagSchema } from './flags.js';

/**
 * FR-FLAG-01 / FR-ADM-03: flags carry a rollout percentage and may be overridden
 * per organisation and/or role.
 */
describe('FR-FLAG contracts', () => {
  it('accepts a minimal flag', () => {
    expect(
      featureFlagSchema.safeParse({ key: 'whatsapp-flows', enabled: true, rolloutPercentage: 25 })
        .success,
    ).toBe(true);
  });

  it('accepts role and organisation targeting', () => {
    expect(
      featureFlagSchema.safeParse({
        key: 'lab-portal',
        enabled: true,
        rolloutPercentage: 100,
        allowedRoles: ['lab_partner'],
        organisationIds: ['org_1'],
      }).success,
    ).toBe(true);
  });

  it.each([-1, 101, 12.5])('rejects rollout percentage %s', (rolloutPercentage) => {
    expect(
      featureFlagSchema.safeParse({ key: 'x', enabled: true, rolloutPercentage }).success,
    ).toBe(false);
  });

  it('rejects an unknown role in targeting', () => {
    expect(
      featureFlagSchema.safeParse({
        key: 'x',
        enabled: true,
        rolloutPercentage: 10,
        allowedRoles: ['superuser'],
      }).success,
    ).toBe(false);
  });

  it('accepts org, role and generic overrides, rejecting unknown fields', () => {
    expect(
      featureFlagOverrideSchema.safeParse({ flagKey: 'x', organisationId: 'org_1', enabled: false })
        .success,
    ).toBe(true);
    expect(
      featureFlagOverrideSchema.safeParse({ flagKey: 'x', role: 'clinician', enabled: true })
        .success,
    ).toBe(true);
    expect(featureFlagOverrideSchema.safeParse({ flagKey: 'x', enabled: true }).success).toBe(true);
    expect(
      featureFlagOverrideSchema.safeParse({ flagKey: 'x', enabled: true, userId: 'u1' }).success,
    ).toBe(false);
  });
});
