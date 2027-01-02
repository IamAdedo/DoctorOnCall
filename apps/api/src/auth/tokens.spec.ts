import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { signAccessToken, TokenVerificationError, verifyAccessToken } from './tokens';

/**
 * FR-AUTH-04: RS256 access tokens, 15-minute TTL.
 */
describe('FR-AUTH-04 RS256 access tokens', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const NOW = 1_700_000_000;

  it('signs and verifies a token carrying subject, role and a 15-minute expiry', () => {
    const token = signAccessToken({ userId: 'user_1', role: 'clinician' }, privateKeyPem, NOW);
    const payload = verifyAccessToken(token, publicKeyPem, NOW);
    expect(payload.sub).toBe('user_1');
    expect(payload.role).toBe('clinician');
    expect(payload.exp - payload.iat).toBe(900);
  });

  it('rejects expired tokens', () => {
    const token = signAccessToken({ userId: 'user_1', role: 'patient' }, privateKeyPem, NOW);
    expect(() => verifyAccessToken(token, publicKeyPem, NOW + 900)).toThrow(TokenVerificationError);
  });

  it('rejects tampered payloads and malformed tokens', () => {
    const token = signAccessToken({ userId: 'user_1', role: 'patient' }, privateKeyPem, NOW);
    const [head, , signature] = token.split('.') as [string, string, string];
    const forgedPayload = Buffer.from(
      JSON.stringify({ sub: 'admin', role: 'sysadmin', iat: NOW, exp: NOW + 900 }),
    ).toString('base64url');
    expect(() =>
      verifyAccessToken(`${head}.${forgedPayload}.${signature}`, publicKeyPem, NOW),
    ).toThrow(TokenVerificationError);
    expect(() => verifyAccessToken('not-a-token', publicKeyPem, NOW)).toThrow(
      TokenVerificationError,
    );
  });

  it('rejects tokens signed with a different key', () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const foreign = signAccessToken(
      { userId: 'user_1', role: 'patient' },
      other.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      NOW,
    );
    expect(() => verifyAccessToken(foreign, publicKeyPem, NOW)).toThrow(TokenVerificationError);
  });
});
