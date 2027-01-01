import { z } from 'zod';
import { roleSchema } from './auth.js';

/**
 * Feature flag configuration (FR-FLAG-01, FR-ADM-03). Evaluation semantics
 * (precedence, deterministic rollout bucketing) live in `@doctoroncall/domain`.
 */

export const featureFlagSchema = z
  .object({
    key: z.string().min(1),
    enabled: z.boolean(),
    /** Stable-hash rollout: 0 = nobody, 100 = everybody. */
    rolloutPercentage: z.number().int().min(0).max(100),
    allowedRoles: z.array(roleSchema).optional(),
    organisationIds: z.array(z.string().min(1)).optional(),
  })
  .strict();
export type FeatureFlag = z.infer<typeof featureFlagSchema>;

export const featureFlagOverrideSchema = z
  .object({
    flagKey: z.string().min(1),
    organisationId: z.string().min(1).optional(),
    role: roleSchema.optional(),
    enabled: z.boolean(),
  })
  .strict();
export type FeatureFlagOverride = z.infer<typeof featureFlagOverrideSchema>;
