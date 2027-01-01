/**
 * Access/refresh token policy (FR-AUTH-04) as pure transitions.
 *
 * - Access tokens live 15 minutes.
 * - Refresh tokens rotate on every use; each belongs to a family (one login session).
 * - Presenting an already-rotated token means the token was copied: the API layer must
 *   treat `reuse_detected` as theft and revoke the whole family (see `revokeRefreshFamily`).
 */

export const ACCESS_TOKEN_TTL_MS = 900_000;

export class RefreshTokenError extends Error {
  readonly code: 'not_active' | 'expired';

  constructor(code: 'not_active' | 'expired', message: string) {
    super(message);
    this.name = 'RefreshTokenError';
    this.code = code;
  }
}

export interface AccessTokenSketch {
  readonly issuedAtMs: number;
  readonly expiresAtMs: number;
}

export function issueAccessToken(
  nowMs: number,
  ttlMs: number = ACCESS_TOKEN_TTL_MS,
): AccessTokenSketch {
  return { issuedAtMs: nowMs, expiresAtMs: nowMs + ttlMs };
}

export function isAccessTokenExpired(token: AccessTokenSketch, nowMs: number): boolean {
  return nowMs >= token.expiresAtMs;
}

export type RefreshTokenStatus = 'active' | 'rotated' | 'revoked';

export interface RefreshTokenRecord {
  readonly id: string;
  readonly familyId: string;
  readonly userId: string;
  readonly status: RefreshTokenStatus;
  readonly issuedAtMs: number;
  readonly expiresAtMs: number;
  readonly replacedById: string | null;
}

export function rotateRefreshToken(
  current: RefreshTokenRecord,
  next: { id: string; issuedAtMs: number; expiresAtMs: number },
  nowMs: number,
): { previous: RefreshTokenRecord; next: RefreshTokenRecord } {
  if (current.status !== 'active') {
    throw new RefreshTokenError(
      'not_active',
      `Refresh token "${current.id}" is ${current.status} and cannot be rotated`,
    );
  }
  if (nowMs >= current.expiresAtMs) {
    throw new RefreshTokenError('expired', `Refresh token "${current.id}" has expired`);
  }
  return {
    previous: { ...current, status: 'rotated', replacedById: next.id },
    next: {
      id: next.id,
      familyId: current.familyId,
      userId: current.userId,
      status: 'active',
      issuedAtMs: next.issuedAtMs,
      expiresAtMs: next.expiresAtMs,
      replacedById: null,
    },
  };
}

export type RefreshPresentation =
  | 'active'
  | 'expired'
  | 'revoked'
  | 'reuse_detected';

export function evaluateRefreshPresentation(
  token: RefreshTokenRecord,
  nowMs: number,
): RefreshPresentation {
  if (token.status === 'revoked') return 'revoked';
  if (token.status === 'rotated') return 'reuse_detected';
  if (nowMs >= token.expiresAtMs) return 'expired';
  return 'active';
}

/** Logout / theft response: revoke every token of one family, leave others untouched. */
export function revokeRefreshFamily(
  tokens: readonly RefreshTokenRecord[],
  familyId: string,
): RefreshTokenRecord[] {
  return tokens.map((token) =>
    token.familyId === familyId ? { ...token, status: 'revoked' as const } : token,
  );
}
