import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller';
import { READINESS_CHECKS, type ReadinessCheck } from './health/readiness';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { PatientsModule } from './patients/patients.module';
import { SyncModule } from './sync/sync.module';
import { PrismaService } from './prisma/prisma.service';

@Module({
  imports: [PrismaModule, AuthModule, SyncModule, PatientsModule],
  controllers: [HealthController],
  providers: [
    {
      provide: READINESS_CHECKS,
      useFactory: (prisma: PrismaService): ReadinessCheck[] => {
        const checks: ReadinessCheck[] = [{ name: 'process', check: () => true }];
        // The database check joins readiness only when a database is configured
        // (production and integration tests); the M0 skeleton boots without one.
        if (process.env.DATABASE_URL) {
          checks.push({ name: 'database', check: () => prisma.ping() });
        }
        return checks;
      },
      inject: [PrismaService],
    },
  ],
})
export class AppModule {}
