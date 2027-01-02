import { createSign, createVerify, randomUUID } from 'node:crypto';

/**
 * RS256 access tokens (FR-AUTH-04): short-lived (15 minutes), signed with the
 * AUTH_PRIVATE_KEY_PEM keypair, verified with AUTH_PUBLIC_KEY_PEM.
 */

export const ACCESS_TOKEN_TTL_SECONDS = 900;

export class TokenVerificationError extends Error {
  readonly code: 'malformed' | 'invalid_signature' | 'expired';

  constructor(code: TokenVerificationError['code'], message: string) {
    super(message);
    this.name = 'TokenVerificationError';
    this.code = code;
  }
}

export interface AccessTokenPayload {
  readonly sub: string;
  readonly role: string;
  readonly iat: number;
  readonly exp: number;
  readonly jti: string;
}

function base64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

export function signAccessToken(
  claims: { userId: string; role: string },
  privateKeyPem: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  ttlSeconds: number = ACCESS_TOKEN_TTL_SECONDS,
): string {
  const header = base64UrlJson({ alg: 'RS256', typ: 'JWT' });
  const payload = base64UrlJson({
    sub: claims.userId,
    role: claims.role,
    iat: nowSeconds,
    exp: nowSeconds + ttlSeconds,
    jti: randomUUID(),
  });
  const signingInput = `${header}.${payload}`;
  const signature = createSign('RSA-SHA256').update(signingInput).sign(privateKeyPem, 'base64url');
  return `${signingInput}.${signature}`;
}

export function verifyAccessToken(
  token: string,
  publicKeyPem: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): AccessTokenPayload {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new TokenVerificationError('malformed', 'Access token must have three parts');
  }
  const [header, payload, signature] = parts as [string, string, string];

  let valid = false;
  try {
    valid = createVerify('RSA-SHA256')
      .update(`${header}.${payload}`)
      .verify(publicKeyPem, Buffer.from(signature, 'base64url'));
  } catch {
    valid = false;
  }
  if (!valid) {
    throw new TokenVerificationError('invalid_signature', 'Access token signature is invalid');
  }

  let parsed: AccessTokenPayload;
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as AccessTokenPayload;
  } catch {
    throw new TokenVerificationError('malformed', 'Access token payload is not valid JSON');
  }
  if (typeof parsed.exp !== 'number' || nowSeconds >= parsed.exp) {
    throw new TokenVerificationError('expired', 'Access token has expired');
  }
  return parsed;
}
