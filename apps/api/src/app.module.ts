import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { HealthController } from './health/health.controller';
import { READINESS_CHECKS, type ReadinessCheck } from './health/readiness';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { PatientsModule } from './patients/patients.module';
import { ConsultationsModule } from './consultations/consultations.module';
import { SyncModule } from './sync/sync.module';
import { TriageModule } from './triage/triage.module';
import { AuthGuard } from './auth/auth.guard';
import { PermissionsGuard } from './auth/permissions.guard';
import { PrismaService } from './prisma/prisma.service';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    SyncModule,
    PatientsModule,
    TriageModule,
    ConsultationsModule,
  ],
  controllers: [HealthController],
  providers: [
    // Global guards (FR-AUTH-04/05): authenticate first, then enforce the
    // RBAC permission declared by @RequirePermission on the route.
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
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
