import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { findDuplicateCandidates, scoreIdentityMatch } from './dedupe.js';

const existing = [
  { id: 'pat_1', fullName: 'Adaeze Obi', phone: '+2348033456789' },
  { id: 'pat_2', fullName: 'Musa Bello', phone: '+234905551234' },
  { id: 'pat_3', fullName: 'Funke Adeyemi', phone: '+2347011122233' },
];

/**
 * FR-PAT-02: warn before creating a duplicate. Phones are often shared within a
 * family, so a phone match alone is "probable", never conclusive - a human confirms.
 */
describe('FR-PAT-02 duplicate patient detection', () => {
  it('flags same name + same phone as likely the same person, regardless of typed format', () => {
    const candidates = findDuplicateCandidates(
      { fullName: '  adaeze   OBI ', phone: '08033456789' },
      existing,
    );
    expect(candidates[0]).toMatchObject({ patientId: 'pat_1', verdict: 'likely_same_person' });
    expect(candidates[0]!.score).toBe(100);
  });

  it('treats a shared family phone with a different name as only probable', () => {
    const match = scoreIdentityMatch(
      { fullName: 'Chidi Obi', phone: '+2348033456789' },
      existing[0]!,
    );
    expect(match.verdict).toBe('probable_duplicate');
    expect(match.reasons).toContain('phone_exact');
  });

  it('treats the same name on a new phone as probable', () => {
    const candidates = findDuplicateCandidates(
      { fullName: 'Musa Bello', phone: '+2348000000000' },
      existing,
    );
    expect(candidates[0]?.patientId).toBe('pat_2');
    expect(candidates[0]?.verdict).toBe('probable_duplicate');
  });

  it('surfaces partial name overlap as possible, and excludes unrelated people', () => {
    const candidates = findDuplicateCandidates(
      { fullName: 'Adaeze Obi Chukwu', phone: '+2348000000001' },
      existing,
    );
    expect(candidates.map((c) => c.patientId)).toContain('pat_1');
    expect(candidates.map((c) => c.patientId)).not.toContain('pat_3');

    const none = findDuplicateCandidates(
      { fullName: 'Zainab Yusuf', phone: '+2348099999999' },
      existing,
    );
    expect(none).toEqual([]);
  });

  it('ignores diacritics and case when comparing names', () => {
    const match = scoreIdentityMatch(
      { fullName: 'Àdaeze Obì', phone: '+2348033456789' },
      existing[0]!,
    );
    expect(match.verdict).toBe('likely_same_person');
  });

  it('ranks candidates by score and caps the result count', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      id: `pat_x${i}`,
      fullName: 'Adaeze Obi',
      phone: '+2348033456789',
    }));
    const candidates = findDuplicateCandidates(
      { fullName: 'Adaeze Obi', phone: '+2348033456789' },
      many,
      3,
    );
    expect(candidates).toHaveLength(3);
    expect(candidates.every((c) => c.verdict === 'likely_same_person')).toBe(true);
  });

  it('scores symmetrically (property)', () => {
    const nameArb = fc
      .array(fc.constantFrom('ada', 'obi', 'musa', 'funke', 'ade'), { minLength: 1, maxLength: 3 })
      .map((parts) => parts.join(' '));
    const phoneArb = fc
      .nat({ max: 999_999 })
      .map((n) => `+23480${String(n).padStart(6, '0')}12`);
    fc.assert(
      fc.property(nameArb, phoneArb, nameArb, phoneArb, (nameA, phoneA, nameB, phoneB) => {
        const forward = scoreIdentityMatch({ fullName: nameA, phone: phoneA }, { fullName: nameB, phone: phoneB });
        const backward = scoreIdentityMatch({ fullName: nameB, phone: phoneB }, { fullName: nameA, phone: phoneA });
        expect(forward.score).toBe(backward.score);
        expect(forward.verdict).toBe(backward.verdict);
      }),
      { seed: 3, numRuns: 300 },
    );
  });
});
