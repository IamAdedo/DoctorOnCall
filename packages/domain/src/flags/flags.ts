import type { FeatureFlag, FeatureFlagOverride, Role } from '@doctoroncall/contracts';

/**
 * Deterministic feature-flag evaluation (FR-FLAG-01).
 *
 * Precedence: organisation+role override > organisation override > role override >
 * generic override > flag definition (kill switch, role gate, organisation allowlist,
 * stable-hash rollout). The same function runs on server and clients, so a decision
 * never differs by where it is evaluated (PRD 7.22).
 */

export class FeatureFlagError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FeatureFlagError';
  }
}

export interface FlagEvaluationContext {
  /** Stable subject for rollout bucketing (user id, device id, ...). */
  readonly subjectId: string;
  readonly organisationId?: string;
  readonly role?: Role;
}

export function createFeatureFlag(input: FeatureFlag): FeatureFlag {
  if (input.key.trim() === '') {
    throw new FeatureFlagError('Feature flag key must not be blank');
  }
  if (
    !Number.isInteger(input.rolloutPercentage) ||
    input.rolloutPercentage < 0 ||
    input.rolloutPercentage > 100
  ) {
    throw new FeatureFlagError(
      `Rollout percentage must be an integer in 0..100, got ${input.rolloutPercentage}`,
    );
  }
  return { ...input };
}

/** FNV-1a 32-bit hash of the bucket seed, mapped to 0..99. Stable across runs/platforms. */
export function rolloutBucket(flagKey: string, subjectId: string, organisationId?: string): number {
  const seed = `${flagKey}|${organisationId ?? ''}|${subjectId}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % 100;
}

function pickOverride(
  flagKey: string,
  context: FlagEvaluationContext,
  overrides: readonly FeatureFlagOverride[],
): FeatureFlagOverride | null {
  const candidates = overrides.filter((o) => o.flagKey === flagKey);
  const org = context.organisationId;
  const role = context.role;

  const tiers: Array<(o: FeatureFlagOverride) => boolean> = [
    // organisation + role (most specific)
    (o) =>
      o.organisationId !== undefined &&
      org !== undefined &&
      o.organisationId === org &&
      o.role !== undefined &&
      role !== undefined &&
      o.role === role,
    // organisation only
    (o) =>
      o.organisationId !== undefined &&
      org !== undefined &&
      o.organisationId === org &&
      o.role === undefined,
    // role only
    (o) =>
      o.role !== undefined &&
      role !== undefined &&
      o.role === role &&
      o.organisationId === undefined,
    // generic
    (o) => o.organisationId === undefined && o.role === undefined,
  ];

  for (const tier of tiers) {
    const match = candidates.find(tier);
    if (match !== undefined) return match;
  }
  return null;
}

export function evaluateFeatureFlag(
  flag: FeatureFlag,
  context: FlagEvaluationContext,
  overrides: readonly FeatureFlagOverride[] = [],
): boolean {
  if (context.subjectId.trim() === '') {
    throw new FeatureFlagError('Flag evaluation requires a non-blank subjectId');
  }
  createFeatureFlag(flag);

  const override = pickOverride(flag.key, context, overrides);
  if (override !== null) {
    return override.enabled;
  }

  if (!flag.enabled) return false;

  if (
    flag.allowedRoles !== undefined &&
    flag.allowedRoles.length > 0 &&
    (context.role === undefined || !flag.allowedRoles.includes(context.role))
  ) {
    return false;
  }

  if (
    flag.organisationIds !== undefined &&
    flag.organisationIds.length > 0 &&
    (context.organisationId === undefined || !flag.organisationIds.includes(context.organisationId))
  ) {
    return false;
  }

  if (flag.rolloutPercentage <= 0) return false;
  if (flag.rolloutPercentage >= 100) return true;
  const bucket = rolloutBucket(flag.key, context.subjectId, context.organisationId);
  return bucket < flag.rolloutPercentage;
}
