import { PrismaClient } from '@doctoroncall/db';
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

/**
 * Prisma service (FR-OPS-01 readiness, FR-OPS-03 migrations).
 *
 * The client connects eagerly only when DATABASE_URL is configured, so the
 * walking skeleton (health endpoints without a database) still boots in unit
 * tests. Production deployments always set DATABASE_URL.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super({
      datasources: {
        db: {
          url:
            process.env.DATABASE_URL ??
            'postgresql://unused:unused@localhost:5432/unused',
        },
      },
    });
  }

  async onModuleInit(): Promise<void> {
    if (process.env.DATABASE_URL) {
      await this.$connect();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  async ping(): Promise<boolean> {
    try {
      await this.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }
}
