/**
 * Phone number canonicalisation (FR-AUTH-01).
 *
 * Patients register with the number they type on their own phone - national formats,
 * spaces and punctuation included. Storage and lookup always use canonical E.164.
 */

export class InvalidPhoneError extends Error {
  constructor(input: string) {
    super(`Invalid phone number: "${input}"`);
    this.name = 'InvalidPhoneError';
  }
}

const E164 = /^\+[1-9]\d{7,14}$/;

/**
 * Converts a typed phone number to canonical E.164.
 * Accepts `+234...`, `234...`, national `0803...`, or bare national digits,
 * with arbitrary spaces/dashes/parentheses. Throws {@link InvalidPhoneError}.
 */
export function normalizePhone(input: string, defaultCountryCode = '+234'): string {
  const trimmed = input.trim();
  if (trimmed === '') {
    throw new InvalidPhoneError(input);
  }

  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits === '') {
    throw new InvalidPhoneError(input);
  }

  const countryDigits = defaultCountryCode.replace(/\D/g, '');
  let fullDigits: string;
  if (hasPlus) {
    fullDigits = digits;
  } else if (digits.startsWith(countryDigits) && digits.length > countryDigits.length) {
    fullDigits = digits;
  } else if (digits.startsWith('0')) {
    fullDigits = countryDigits + digits.slice(1);
  } else {
    fullDigits = countryDigits + digits;
  }

  const candidate = `+${fullDigits}`;
  if (!E164.test(candidate)) {
    throw new InvalidPhoneError(input);
  }
  return candidate;
}
