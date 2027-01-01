import { describe, expect, it } from 'vitest';
import {
  ACCESS_TOKEN_TTL_MS,
  evaluateRefreshPresentation,
  isAccessTokenExpired,
  issueAccessToken,
  RefreshTokenError,
  revokeRefreshFamily,
  rotateRefreshToken,
  type RefreshTokenRecord,
} from './tokens.js';

const NOW = 10_000_000;

function activeToken(overrides: Partial<RefreshTokenRecord> = {}): RefreshTokenRecord {
  return {
    id: 'rt_1',
    familyId: 'fam_1',
    userId: 'user_1',
    status: 'active',
    issuedAtMs: NOW,
    expiresAtMs: NOW + 7_200_000,
    replacedById: null,
    ...overrides,
  };
}

/**
 * FR-AUTH-04: short-lived access tokens (15 min), rotating refresh tokens,
 * reuse of a rotated token is treated as theft and revokes the family.
 */
describe('FR-AUTH-04 token policy', () => {
  it('issues access tokens valid for 15 minutes', () => {
    const token = issueAccessToken(NOW);
    expect(token.expiresAtMs - token.issuedAtMs).toBe(ACCESS_TOKEN_TTL_MS);
    expect(ACCESS_TOKEN_TTL_MS).toBe(900_000);
    expect(isAccessTokenExpired(token, NOW + 899_999)).toBe(false);
    expect(isAccessTokenExpired(token, NOW + 900_000)).toBe(true);
  });

  it('rotates a refresh token, marking the old one replaced-by the new one', () => {
    const { previous, next } = rotateRefreshToken(activeToken(), {
      id: 'rt_2',
      issuedAtMs: NOW + 60_000,
      expiresAtMs: NOW + 7_260_000,
    }, NOW + 60_000);

    expect(previous.status).toBe('rotated');
    expect(previous.replacedById).toBe('rt_2');
    expect(next.id).toBe('rt_2');
    expect(next.familyId).toBe('fam_1');
    expect(next.userId).toBe('user_1');
    expect(next.status).toBe('active');
  });

  it('refuses to rotate a non-active or expired token', () => {
    const next = { id: 'rt_2', issuedAtMs: NOW, expiresAtMs: NOW + 1000 };
    expect(() => rotateRefreshToken(activeToken({ status: 'rotated' }), next, NOW)).toThrow(
      RefreshTokenError,
    );
    expect(() => rotateRefreshToken(activeToken(), next, NOW + 7_200_000)).toThrow(/expired/);
  });

  it('classifies presented tokens, treating rotated as reuse', () => {
    expect(evaluateRefreshPresentation(activeToken(), NOW)).toBe('active');
    expect(evaluateRefreshPresentation(activeToken({ status: 'rotated' }), NOW)).toBe(
      'reuse_detected',
    );
    expect(evaluateRefreshPresentation(activeToken({ status: 'revoked' }), NOW)).toBe('revoked');
    expect(evaluateRefreshPresentation(activeToken(), NOW + 7_200_000)).toBe('expired');
  });

  it('revokes every token in a family (logout / theft response) and only that family', () => {
    const tokens = [
      activeToken(),
      activeToken({ id: 'rt_9', familyId: 'fam_2' }),
      activeToken({ id: 'rt_2', status: 'rotated' }),
    ];
    const revoked = revokeRefreshFamily(tokens, 'fam_1');
    expect(revoked.map((t) => t.status)).toEqual(['revoked', 'active', 'revoked']);
    // Inputs are not mutated.
    expect(tokens[0]!.status).toBe('active');
  });
});
