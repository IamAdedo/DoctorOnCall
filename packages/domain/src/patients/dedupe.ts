import { normalizePhone } from '../auth/phone.js';

/**
 * Duplicate-patient detection (FR-PAT-02).
 *
 * Registration must warn before creating a probable duplicate, but never silently
 * merge: phones are commonly shared within a family in our setting, so a phone match
 * alone is only "probable". Scoring is explainable (named reasons) so clinic staff can
 * verify with the patient before deciding.
 */

export interface PatientIdentityInput {
  readonly fullName: string;
  readonly phone: string;
}

export interface StoredPatientIdentity extends PatientIdentityInput {
  readonly id: string;
}

export type DuplicateVerdict =
  | 'likely_same_person'
  | 'probable_duplicate'
  | 'possible_duplicate'
  | 'no_match';

export interface IdentityMatch {
  readonly score: number;
  readonly verdict: DuplicateVerdict;
  readonly reasons: readonly string[];
}

export interface DuplicateCandidate {
  readonly patientId: string;
  readonly score: number;
  readonly verdict: Exclude<DuplicateVerdict, 'no_match'>;
  readonly reasons: readonly string[];
}

/** Lowercases, strips diacritics and collapses whitespace for name comparison. */
export function normalizeNameForMatch(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

interface NormalizedIdentity {
  readonly name: string;
  readonly tokens: readonly string[];
  readonly phone: string;
}

function normalizeIdentity(input: PatientIdentityInput): NormalizedIdentity {
  const name = normalizeNameForMatch(input.fullName);
  return {
    name,
    tokens: name === '' ? [] : name.split(' '),
    phone: normalizePhone(input.phone),
  };
}

function verdictFor(score: number): DuplicateVerdict {
  if (score >= 90) return 'likely_same_person';
  if (score >= 50) return 'probable_duplicate';
  if (score >= 30) return 'possible_duplicate';
  return 'no_match';
}

export function scoreIdentityMatch(a: PatientIdentityInput, b: PatientIdentityInput): IdentityMatch {
  const left = normalizeIdentity(a);
  const right = normalizeIdentity(b);

  let score = 0;
  const reasons: string[] = [];

  if (left.phone === right.phone) {
    score += 50;
    reasons.push('phone_exact');
  } else if (
    left.phone.length >= 4 &&
    right.phone.length >= 4 &&
    left.phone.slice(-4) === right.phone.slice(-4)
  ) {
    score += 10;
    reasons.push('phone_last4_match');
  }

  if (left.name !== '' && left.name === right.name) {
    score += 50;
    reasons.push('name_exact');
  } else {
    const leftSet = new Set(left.tokens);
    const rightSet = new Set(right.tokens);
    const setsEqual =
      leftSet.size === rightSet.size && [...leftSet].every((t) => rightSet.has(t));

    if (setsEqual && leftSet.size > 0) {
      score += 40;
      reasons.push('name_tokens_equal');
    } else {
      const union = new Set([...leftSet, ...rightSet]);
      const intersection = [...leftSet].filter((t) => rightSet.has(t)).length;
      if (union.size > 0 && intersection / union.size >= 0.5) {
        score += 15;
        reasons.push('name_tokens_overlap');
      }
      const surnameLeft = left.tokens[left.tokens.length - 1];
      const surnameRight = right.tokens[right.tokens.length - 1];
      if (surnameLeft !== undefined && surnameLeft === surnameRight) {
        score += 20;
        reasons.push('surname_match');
      }
      if (left.tokens[0] !== undefined && left.tokens[0] === right.tokens[0]) {
        score += 15;
        reasons.push('first_name_match');
      }
    }
  }

  const capped = Math.min(score, 100);
  return { score: capped, verdict: verdictFor(capped), reasons };
}

export function findDuplicateCandidates(
  candidate: PatientIdentityInput,
  existing: readonly StoredPatientIdentity[],
  limit = 5,
): DuplicateCandidate[] {
  return existing
    .map((record) => {
      const match = scoreIdentityMatch(candidate, record);
      return {
        patientId: record.id,
        score: match.score,
        verdict: match.verdict,
        reasons: match.reasons,
      };
    })
    .filter((c): c is DuplicateCandidate => c.verdict !== 'no_match')
    .sort((x, y) => y.score - x.score || x.patientId.localeCompare(y.patientId))
    .slice(0, Math.max(0, limit));
}
