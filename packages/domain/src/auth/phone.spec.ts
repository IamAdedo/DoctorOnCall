import { describe, expect, it } from 'vitest';
import { InvalidPhoneError, normalizePhone } from './phone.js';

/**
 * FR-AUTH-01: patients are identified by phone. National formats typed on cheap
 * phones (0803..., spaces, dashes) must canonicalise to E.164 before storage.
 */
describe('FR-AUTH-01 phone normalisation', () => {
  it('converts a Nigerian national number to E.164', () => {
    expect(normalizePhone('08033456789')).toBe('+2348033456789');
  });

  it('keeps an already-canonical number unchanged', () => {
    expect(normalizePhone('+2348033456789')).toBe('+2348033456789');
  });

  it('adds + when the country code is given without it', () => {
    expect(normalizePhone('2348033456789')).toBe('+2348033456789');
  });

  it('adds the default country code to a bare national number', () => {
    expect(normalizePhone('8033456789')).toBe('+2348033456789');
  });

  it('strips spaces, dashes and parentheses', () => {
    expect(normalizePhone('+234 (803) 345-6789')).toBe('+2348033456789');
    expect(normalizePhone('0803 345 6789')).toBe('+2348033456789');
  });

  it('honours an explicit default country code', () => {
    expect(normalizePhone('0244123456', '+233')).toBe('+233244123456');
  });

  it.each(['', '123', 'abc', '+234', '+999999999999999999', '0803'])
    ('rejects invalid phone %j', (input) => {
      expect(() => normalizePhone(input)).toThrow(InvalidPhoneError);
    });
});
