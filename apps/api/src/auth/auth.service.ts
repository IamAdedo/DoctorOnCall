import {
  otpRequestSchema,
  otpVerifySchema,
  refreshTokenRequestSchema,
  staffLoginSchema,
  type AuthSession,
} from '@doctoroncall/contracts';
import {
  evaluateLoginAttempt,
  evaluateOtpRequestQuota,
  evaluateRefreshPresentation,
  issueOtp,
  normalizePhone,
  recordFailedLogin,
  recordSuccessfulLogin,
  rotateRefreshToken,
  verifyOtp,
  type OtpChallenge as DomainOtpChallenge,
} from '@doctoroncall/domain';
import type { Prisma } from '@doctoroncall/db';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';
import argon2 from 'argon2';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ACCESS_TOKEN_TTL_SECONDS, signAccessToken } from './tokens';

const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const OTP_WINDOW_MS = 3_600_000;
const OTP_MAX_REQUESTS_PER_HOUR = 5;

export interface RequestOtpResult {
  readonly phone: string;
  readonly expiresInSeconds: number;
  /** Internal only - the controller exposes this solely outside production. */
  readonly code: string;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function badRequest(message: string, issues: unknown): BadRequestException {
  return new BadRequestException({ message, issues });
}

/**
 * OTP + staff authentication and session lifecycle (FR-AUTH-01/02/04/08), built
 * on the pure domain policy (issue/verify/rotate/lockout transitions) with
 * Postgres persistence. SMS/WhatsApp delivery of the code arrives with the
 * channels milestone; until then the code is returned outside production only.
 */
@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  async requestOtp(rawBody: unknown): Promise<RequestOtpResult> {
    const parsed = otpRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw badRequest('Invalid OTP request', parsed.error.issues);
    }
    const phone = normalizePhone(parsed.data.phone);
    const nowMs = Date.now();

    const recent = await this.prisma.otpChallenge.findMany({
      where: { phone },
      select: { createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    const quota = evaluateOtpRequestQuota(
      recent.map((row) => row.createdAt.getTime()),
      nowMs,
      { windowMs: OTP_WINDOW_MS, maxRequests: OTP_MAX_REQUESTS_PER_HOUR },
    );
    if (!quota.allowed) {
      throw new HttpException(
        {
          code: 'OTP_RATE_LIMITED',
          message: 'Too many OTP requests for this phone number',
          retryAt: quota.retryAtMs !== null ? new Date(quota.retryAtMs).toISOString() : null,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // A newly issued code supersedes any still-active earlier code.
    await this.prisma.otpChallenge.updateMany({
      where: { phone, consumed: false, invalidated: false },
      data: { invalidated: true },
    });

    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const { challenge } = issueOtp({
      phone,
      code,
      digest: this.digestFor(phone),
      nowMs,
    });
    await this.prisma.otpChallenge.create({
      data: {
        phone: challenge.phone,
        digest: challenge.digest,
        attempts: challenge.attempts,
        maxAttempts: challenge.maxAttempts,
        expiresAt: new Date(challenge.expiresAtMs),
      },
    });
    await this.audit('auth.otp.requested', null, { phoneLast4: phone.slice(-4) });
    return { phone, expiresInSeconds: 600, code };
  }

  async verifyOtp(rawBody: unknown): Promise<AuthSession> {
    const parsed = otpVerifySchema.safeParse(rawBody);
    if (!parsed.success) {
      throw badRequest('Invalid OTP verification', parsed.error.issues);
    }
    const phone = normalizePhone(parsed.data.phone);

    const row = await this.prisma.otpChallenge.findFirst({
      where: { phone, consumed: false, invalidated: false },
      orderBy: { createdAt: 'desc' },
    });
    if (row === null) {
      throw new UnauthorizedException('Invalid or expired code');
    }

    const domainChallenge: DomainOtpChallenge = {
      phone: row.phone,
      digest: row.digest,
      issuedAtMs: row.createdAt.getTime(),
      expiresAtMs: row.expiresAt.getTime(),
      attempts: row.attempts,
      maxAttempts: row.maxAttempts,
      consumed: row.consumed,
      invalidated: row.invalidated,
    };
    const result = verifyOtp(domainChallenge, parsed.data.code, this.digestFor(phone), Date.now());
    await this.prisma.otpChallenge.update({
      where: { id: row.id },
      data: {
        attempts: result.challenge.attempts,
        consumed: result.challenge.consumed,
        invalidated: result.challenge.invalidated,
      },
    });
    if (result.status !== 'ok') {
      await this.audit('auth.otp.verify_failed', null, {
        phoneLast4: phone.slice(-4),
        status: result.status,
      });
      throw new UnauthorizedException('Invalid or expired code');
    }

    const user = await this.prisma.user.upsert({
      where: { phone },
      create: { phone, role: 'patient' },
      update: {},
    });
    await this.audit('auth.otp.verified', user.id, { phoneLast4: phone.slice(-4) });
    return this.issueSession(user.id, user.role);
  }

  async staffLogin(rawBody: unknown): Promise<AuthSession> {
    const parsed = staffLoginSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw badRequest('Invalid login request', parsed.error.issues);
    }
    const phone = normalizePhone(parsed.data.phone);
    const user = await this.prisma.user.findUnique({ where: { phone } });
    if (user === null || user.passwordHash === null) {
      throw new UnauthorizedException('Invalid phone or password');
    }

    const nowMs = Date.now();
    const lockoutState = {
      failedAttempts: user.failedLoginAttempts,
      lockedUntilMs: user.lockedUntil?.getTime() ?? null,
      lastFailedAtMs: user.lastFailedAt?.getTime() ?? null,
    };
    const attempt = evaluateLoginAttempt(lockoutState, nowMs);
    if (!attempt.allowed) {
      throw new HttpException(
        {
          code: 'ACCOUNT_LOCKED',
          message: 'Account is temporarily locked after repeated failed logins',
          retryAt: attempt.retryAtMs !== null ? new Date(attempt.retryAtMs).toISOString() : null,
        },
        HttpStatus.LOCKED,
      );
    }

    let passwordOk = false;
    try {
      passwordOk = await argon2.verify(user.passwordHash, parsed.data.password);
    } catch {
      passwordOk = false;
    }

    if (!passwordOk) {
      const next = recordFailedLogin(lockoutState, nowMs);
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: next.failedAttempts,
          lockedUntil: next.lockedUntilMs !== null ? new Date(next.lockedUntilMs) : null,
          lastFailedAt: next.lastFailedAtMs !== null ? new Date(next.lastFailedAtMs) : null,
        },
      });
      await this.audit('auth.login.failed', user.id, {});
      throw new UnauthorizedException('Invalid phone or password');
    }

    const cleared = recordSuccessfulLogin(lockoutState);
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: cleared.failedAttempts,
        lockedUntil: null,
        lastFailedAt: null,
      },
    });
    await this.audit('auth.login.success', user.id, {});
    return this.issueSession(user.id, user.role);
  }

  async refresh(rawBody: unknown): Promise<AuthSession> {
    const parsed = refreshTokenRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw badRequest('Invalid refresh request', parsed.error.issues);
    }
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256Hex(parsed.data.refreshToken) },
    });
    if (row === null) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const nowMs = Date.now();
    const presentation = evaluateRefreshPresentation(
      {
        id: row.id,
        familyId: row.familyId,
        userId: row.userId,
        status: row.status as 'active' | 'rotated' | 'revoked',
        issuedAtMs: row.createdAt.getTime(),
        expiresAtMs: row.expiresAt.getTime(),
        replacedById: row.replacedById,
      },
      nowMs,
    );

    if (presentation === 'reuse_detected') {
      await this.prisma.refreshToken.updateMany({
        where: { familyId: row.familyId },
        data: { status: 'revoked' },
      });
      await this.audit('auth.refresh_token.reuse_detected', row.userId, {
        familyId: row.familyId,
      });
      throw new UnauthorizedException('Refresh token reuse detected; session revoked');
    }
    if (presentation !== 'active') {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const user = await this.prisma.user.findUnique({ where: { id: row.userId } });
    if (user === null || !user.isActive) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const nextId = randomUUID();
    const nextRefreshToken = this.newRefreshTokenString();
    const { previous } = rotateRefreshToken(
      {
        id: row.id,
        familyId: row.familyId,
        userId: row.userId,
        status: 'active',
        issuedAtMs: row.createdAt.getTime(),
        expiresAtMs: row.expiresAt.getTime(),
        replacedById: null,
      },
      { id: nextId, issuedAtMs: nowMs, expiresAtMs: nowMs + REFRESH_TOKEN_TTL_MS },
      nowMs,
    );

    await this.prisma.$transaction([
      this.prisma.refreshToken.update({
        where: { id: previous.id },
        data: { status: previous.status, replacedById: previous.replacedById },
      }),
      this.prisma.refreshToken.create({
        data: {
          id: nextId,
          userId: row.userId,
          familyId: row.familyId,
          tokenHash: sha256Hex(nextRefreshToken),
          status: 'active',
          expiresAt: new Date(nowMs + REFRESH_TOKEN_TTL_MS),
        },
      }),
    ]);

    return this.buildSession(user.id, user.role, nextRefreshToken);
  }

  async logout(rawBody: unknown): Promise<void> {
    const parsed = refreshTokenRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw badRequest('Invalid logout request', parsed.error.issues);
    }
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256Hex(parsed.data.refreshToken) },
    });
    if (row !== null) {
      await this.prisma.refreshToken.updateMany({
        where: { familyId: row.familyId },
        data: { status: 'revoked' },
      });
      await this.audit('auth.logout', row.userId, {});
    }
  }

  private digestFor(phone: string): (code: string) => string {
    return (code: string) => sha256Hex(`${phone}:${code}`);
  }

  private newRefreshTokenString(): string {
    return `rt_${randomBytes(32).toString('base64url')}`;
  }

  private signingKeyPem(): string {
    const pem = process.env.AUTH_PRIVATE_KEY_PEM;
    if (!pem) {
      throw new InternalServerErrorException('AUTH_PRIVATE_KEY_PEM is not configured');
    }
    return pem;
  }

  private async issueSession(userId: string, role: string): Promise<AuthSession> {
    const refreshToken = this.newRefreshTokenString();
    const familyId = randomUUID();
    await this.prisma.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash: sha256Hex(refreshToken),
        status: 'active',
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      },
    });
    return this.buildSession(userId, role, refreshToken);
  }

  private buildSession(userId: string, role: string, refreshToken: string): AuthSession {
    return {
      accessToken: signAccessToken({ userId, role }, this.signingKeyPem()),
      refreshToken,
      expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS,
      userId,
      role: role as AuthSession['role'],
    };
  }

  private async audit(
    action: string,
    actorUserId: string | null,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await this.prisma.auditEvent.create({
      data: { action, actorUserId, metadata: metadata as Prisma.InputJsonValue },
    });
  }
}
