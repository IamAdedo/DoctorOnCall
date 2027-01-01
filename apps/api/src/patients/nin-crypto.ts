import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * NIN field-level encryption (FR-PAT-03): AES-256-GCM with a per-record random IV.
 * Ciphertext format: `v1:<ivHex>:<tagHex>:<cipherHex>`. The 32-byte key comes from
 * NIN_ENCRYPTION_KEY (hex) in the environment - never from the database or the repo.
 */

export class NinCryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NinCryptoError';
  }
}

function parseKey(keyHex: string): Buffer {
  const key = Buffer.from(keyHex ?? '', 'hex');
  if (key.length !== 32) {
    throw new NinCryptoError(
      'NIN_ENCRYPTION_KEY must be exactly 32 bytes encoded as 64 hex characters',
    );
  }
  return key;
}

export function encryptNin(nin: string, keyHex: string): string {
  const key = parseKey(keyHex);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(nin, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${ciphertext.toString('hex')}`;
}

export function decryptNin(ciphertext: string, keyHex: string): string {
  const key = parseKey(keyHex);
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new NinCryptoError('Unrecognised NIN ciphertext format');
  }
  const [, ivHex, tagHex, cipherHex] = parts as [string, string, string, string];
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(cipherHex, 'hex')), decipher.final()]).toString(
    'utf8',
  );
}

/** Display form: never expose more than the last four digits. */
export function maskNin(nin: string): string {
  if (nin.length <= 4) return '*'.repeat(nin.length);
  return '*'.repeat(nin.length - 4) + nin.slice(-4);
}
