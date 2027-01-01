import { describe, expect, it } from 'vitest';
import { decryptNin, encryptNin, maskNin, NinCryptoError } from './nin-crypto.js';

/**
 * FR-PAT-03: NINs are stored encrypted (AES-256-GCM), never in plaintext,
 * and displayed masked.
 */
describe('FR-PAT-03 NIN field encryption', () => {
  const keyHex = 'ab'.repeat(32); // 32-byte test key
  const nin = '12345678901';

  it('round-trips encrypt/decrypt', () => {
    expect(decryptNin(encryptNin(nin, keyHex), keyHex)).toBe(nin);
  });

  it('never embeds the plaintext and uses a fresh IV each time', () => {
    const first = encryptNin(nin, keyHex);
    const second = encryptNin(nin, keyHex);
    expect(first).not.toContain(nin);
    expect(first.startsWith('v1:')).toBe(true);
    expect(first).not.toBe(second);
  });

  it('rejects keys that are not 32 bytes', () => {
    expect(() => encryptNin(nin, 'abcd')).toThrow(NinCryptoError);
    expect(() => encryptNin(nin, '')).toThrow(NinCryptoError);
  });

  it('detects tampering on decrypt', () => {
    const encrypted = encryptNin(nin, keyHex);
    const tampered = encrypted.slice(0, -2) + (encrypted.endsWith('00') ? 'ff' : '00');
    expect(() => decryptNin(tampered, keyHex)).toThrow();
  });

  it('masks all but the last four digits', () => {
    expect(maskNin(nin)).toBe('*******8901');
  });
});
