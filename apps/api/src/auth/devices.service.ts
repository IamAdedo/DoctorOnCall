import { deviceEnrollRequestSchema, type DeviceEnrollResponse } from '@doctoroncall/contracts';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';

export interface DeviceSummary {
  readonly id: string;
  readonly label: string | null;
  readonly platform: string | null;
  readonly isRevoked: boolean;
  readonly lastSeenAt: string | null;
  readonly createdAt: string;
}

/**
 * Device enrollment (FR-SYNC-01, FR-AUTH-06): a one-time secret is issued at
 * enrollment and only its SHA-256 hash is stored. Revocation is immediate and
 * owned devices are listable by their user.
 */
@Injectable()
export class DevicesService {
  constructor(private readonly prisma: PrismaService) {}

  async enroll(userId: string, rawBody: unknown): Promise<DeviceEnrollResponse> {
    const parsed = deviceEnrollRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid device enrollment',
        issues: parsed.error.issues,
      });
    }
    const deviceSecret = `devsec_${randomBytes(32).toString('base64url')}`;
    const credentialHash = createHash('sha256').update(deviceSecret).digest('hex');
    const device = await this.prisma.device.create({
      data: {
        userId,
        label: parsed.data.label ?? null,
        platform: parsed.data.platform ?? null,
        credentialHash,
      },
    });
    return {
      deviceId: device.id,
      deviceSecret,
      createdAt: device.createdAt.toISOString(),
    };
  }

  async listForUser(userId: string): Promise<{ devices: DeviceSummary[] }> {
    const rows = await this.prisma.device.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return { devices: rows.map((row) => this.toSummary(row)) };
  }

  async revoke(userId: string, deviceId: string): Promise<DeviceSummary> {
    const row = await this.prisma.device.findUnique({ where: { id: deviceId } });
    if (row === null || row.userId !== userId) {
      throw new NotFoundException(`Device "${deviceId}" not found`);
    }
    const updated = await this.prisma.device.update({
      where: { id: deviceId },
      data: { isRevoked: true },
    });
    return this.toSummary(updated);
  }

  private toSummary(row: {
    id: string;
    label: string | null;
    platform: string | null;
    isRevoked: boolean;
    lastSeenAt: Date | null;
    createdAt: Date;
  }): DeviceSummary {
    return {
      id: row.id,
      label: row.label,
      platform: row.platform,
      isRevoked: row.isRevoked,
      lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
