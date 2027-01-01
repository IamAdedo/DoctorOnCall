import type { FeatureFlag } from '@doctoroncall/contracts';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  createFeatureFlag,
  evaluateFeatureFlag,
  FeatureFlagError,
  rolloutBucket,
  type FlagEvaluationContext,
} from './flags.js';

function flag(overrides: Partial<FeatureFlag> = {}): FeatureFlag {
  return { key: 'whatsapp-flows', enabled: true, rolloutPercentage: 100, ...overrides };
}

function ctx(overrides: Partial<FlagEvaluationContext> = {}): FlagEvaluationContext {
  return { subjectId: 'user_1', ...overrides };
}

/**
 * FR-FLAG-01: deterministic evaluation by organisation, role and stable-hash
 * percentage. Same inputs always give the same decision - on server and clients.
 */
describe('FR-FLAG-01 feature flag evaluation', () => {
  it('honours the master kill switch', () => {
    expect(evaluateFeatureFlag(flag({ enabled: false }), ctx())).toBe(false);
  });

  it('rollout bounds: 0% admits nobody, 100% admits everybody', () => {
    expect(evaluateFeatureFlag(flag({ rolloutPercentage: 0 }), ctx())).toBe(false);
    expect(evaluateFeatureFlag(flag({ rolloutPercentage: 100 }), ctx())).toBe(true);
  });

  it('is deterministic for a partial rollout', () => {
    const partial = flag({ rolloutPercentage: 50 });
    const results = Array.from({ length: 5 }, () => evaluateFeatureFlag(partial, ctx()));
    expect(new Set(results).size).toBe(1);
  });

  it('buckets subjects into 0..99 stably', () => {
    for (const subject of ['user_1', 'pat_9', 'org_3:admin']) {
      const bucket = rolloutBucket('whatsapp-flows', subject);
      expect(bucket).toBeGreaterThanOrEqual(0);
      expect(bucket).toBeLessThan(100);
      expect(rolloutBucket('whatsapp-flows', subject)).toBe(bucket);
    }
  });

  it('distributes a 50% rollout roughly evenly (property)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.nat({ max: 100_000 }).map((n) => `subject-${n}`),
          {
            minLength: 400,
            maxLength: 400,
          },
        ),
        (subjects) => {
          const partial = flag({ rolloutPercentage: 50 });
          const enabled = subjects.filter((s) =>
            evaluateFeatureFlag(partial, { subjectId: s }),
          ).length;
          expect(enabled).toBeGreaterThan(140);
          expect(enabled).toBeLessThan(260);
        },
      ),
      { seed: 11, numRuns: 5 },
    );
  });

  it('gates by allowed roles when configured', () => {
    const gated = flag({ allowedRoles: ['lab_partner'] });
    expect(evaluateFeatureFlag(gated, ctx({ role: 'lab_partner' }))).toBe(true);
    expect(evaluateFeatureFlag(gated, ctx({ role: 'clinician' }))).toBe(false);
    expect(evaluateFeatureFlag(gated, ctx())).toBe(false);
  });

  it('gates by organisation allowlist when configured', () => {
    const gated = flag({ organisationIds: ['org_1'] });
    expect(evaluateFeatureFlag(gated, ctx({ organisationId: 'org_1' }))).toBe(true);
    expect(evaluateFeatureFlag(gated, ctx({ organisationId: 'org_2' }))).toBe(false);
    expect(evaluateFeatureFlag(gated, ctx())).toBe(false);
  });

  it('applies overrides with org > role > generic precedence', () => {
    const base = flag({ enabled: false, rolloutPercentage: 0 });
    const overrides = [
      { flagKey: 'whatsapp-flows', enabled: true }, // generic
      { flagKey: 'whatsapp-flows', role: 'clinician' as const, enabled: false },
      { flagKey: 'whatsapp-flows', organisationId: 'org_1', enabled: true },
    ];
    // Org override wins for a clinician inside org_1.
    expect(
      evaluateFeatureFlag(base, ctx({ role: 'clinician', organisationId: 'org_1' }), overrides),
    ).toBe(true);
    // Role override beats generic elsewhere.
    expect(evaluateFeatureFlag(base, ctx({ role: 'clinician' }), overrides)).toBe(false);
    // Generic override applies to everyone else.
    expect(evaluateFeatureFlag(base, ctx({ role: 'patient' }), overrides)).toBe(true);
    // Overrides for other flags are ignored.
    expect(evaluateFeatureFlag(base, ctx(), [{ flagKey: 'other-flag', enabled: true }])).toBe(
      false,
    );
  });

  it('validates flag definitions and evaluation contexts', () => {
    expect(() => createFeatureFlag(flag({ rolloutPercentage: 101 }))).toThrow(FeatureFlagError);
    expect(() => createFeatureFlag(flag({ rolloutPercentage: 12.5 }))).toThrow(FeatureFlagError);
    expect(() => createFeatureFlag(flag({ key: ' ' }))).toThrow(FeatureFlagError);
    expect(() => evaluateFeatureFlag(flag(), { subjectId: '' })).toThrow(FeatureFlagError);
  });
});
