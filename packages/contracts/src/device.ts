import { z } from 'zod';

/**
 * Device enrollment contracts (FR-SYNC-01, FR-AUTH-06). The secret is returned
 * exactly once at enrollment; only its hash is stored server-side.
 */

export const deviceEnrollRequestSchema = z
  .object({
    label: z.string().trim().min(1).max(120).optional(),
    platform: z.string().trim().min(1).max(40).optional(),
  })
  .strict();
export type DeviceEnrollRequest = z.infer<typeof deviceEnrollRequestSchema>;

export const deviceEnrollResponseSchema = z
  .object({
    deviceId: z.string().min(1),
    deviceSecret: z.string().min(1),
    createdAt: z.string().datetime(),
  })
  .strict();
export type DeviceEnrollResponse = z.infer<typeof deviceEnrollResponseSchema>;
