import { describe, expect, it } from 'vitest';
import { deviceEnrollRequestSchema, deviceEnrollResponseSchema } from './device.js';

/**
 * FR-SYNC-01 / FR-AUTH-06: devices enroll with a label/platform and receive a
 * one-time credential secret (only its hash is stored server-side).
 */
describe('FR-SYNC-01 device enrollment contracts', () => {
  it('accepts an enrollment request with optional label and platform', () => {
    expect(deviceEnrollRequestSchema.safeParse({}).success).toBe(true);
    expect(
      deviceEnrollRequestSchema.safeParse({ label: 'Clinic tablet 1', platform: 'android' })
        .success,
    ).toBe(true);
  });

  it('rejects unknown fields on enrollment', () => {
    expect(deviceEnrollRequestSchema.safeParse({ serial: 'X1' }).success).toBe(false);
  });

  it('describes the one-time credential response', () => {
    expect(
      deviceEnrollResponseSchema.safeParse({
        deviceId: 'dev_1',
        deviceSecret: 'secret-once',
        createdAt: '2027-01-01T00:00:00.000Z',
      }).success,
    ).toBe(true);
    expect(deviceEnrollResponseSchema.safeParse({ deviceId: 'dev_1' }).success).toBe(false);
  });
});
