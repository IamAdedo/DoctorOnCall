import type {
  AnswerValue,
  QuestionNode,
  TriageNode,
  TriageOutcome,
  TriageTemplate,
  Urgency,
} from '@doctoroncall/contracts';

/**
 * Pure triage session engine (FR-TRI-04/05/06).
 *
 * Sessions are plain data and every transition returns a new session - no IO, no clock,
 * no randomness - so the same code runs offline on a clinic device and on the server,
 * and is fully property-testable. Theorems enforced here:
 *
 * - A red-flag answer records an escalation *immediately* (the API layer creates the
 *   urgent human task from `escalations`) and raises an urgency floor.
 * - The floor is monotonic: later answers can never lower the final urgency.
 * - Completion always carries an effective outcome (urgency, advice, referral).
 */

export const URGENCY_ORDER: Record<Urgency, number> = {
  self_care: 0,
  routine: 1,
  semi_urgent: 2,
  urgent: 3,
  emergency: 4,
};

export function maxUrgency(a: Urgency, b: Urgency): Urgency {
  return URGENCY_ORDER[a] >= URGENCY_ORDER[b] ? a : b;
}

export interface TriageAnswerRecord {
  readonly nodeId: string;
  readonly value: AnswerValue;
  /** Caller-supplied timestamp (ISO). The domain never reads the clock. */
  readonly answeredAt?: string;
}

export interface RedFlagEscalation {
  readonly nodeId: string;
  readonly answer: AnswerValue;
  readonly escalateToOutcomeId: string;
  readonly urgency: Urgency;
}

export interface EffectiveOutcome {
  readonly outcomeId: string;
  /** Urgency after applying any red-flag floor. */
  readonly urgency: Urgency;
  /** Urgency of the outcome the path actually reached. */
  readonly baseUrgency: Urgency;
  readonly adviceKey: string;
  readonly referralRequired: boolean;
  /** True when a red-flag floor raised the urgency above the base outcome. */
  readonly escalated: boolean;
}

export interface TriageSession {
  readonly templateId: string;
  readonly templateVersion: number;
  readonly currentNodeId: string;
  readonly status: 'in_progress' | 'completed';
  readonly answers: readonly TriageAnswerRecord[];
  readonly urgencyFloor: Urgency | null;
  readonly escalations: readonly RedFlagEscalation[];
  readonly outcome: EffectiveOutcome | null;
}

export type TriageSessionErrorCode =
  | 'template_invalid'
  | 'unknown_node'
  | 'unknown_outcome'
  | 'not_question_node'
  | 'not_info_node'
  | 'session_completed'
  | 'invalid_answer';

export class TriageSessionError extends Error {
  readonly code: TriageSessionErrorCode;

  constructor(code: TriageSessionErrorCode, message: string) {
    super(message);
    this.name = 'TriageSessionError';
    this.code = code;
  }
}

function nodeById(template: TriageTemplate, nodeId: string): TriageNode {
  const node = template.nodes.find((n) => n.id === nodeId);
  if (node === undefined) {
    throw new TriageSessionError('unknown_node', `Unknown triage node "${nodeId}"`);
  }
  return node;
}

function outcomeById(template: TriageTemplate, outcomeId: string): TriageOutcome {
  const outcome = template.outcomes.find((o) => o.id === outcomeId);
  if (outcome === undefined) {
    throw new TriageSessionError('unknown_outcome', `Unknown triage outcome "${outcomeId}"`);
  }
  return outcome;
}

function completeSession(
  template: TriageTemplate,
  draft: Omit<TriageSession, 'status' | 'currentNodeId' | 'outcome'>,
  outcomeNodeId: string,
): TriageSession {
  const node = nodeById(template, outcomeNodeId);
  if (node.type !== 'outcome') {
    throw new TriageSessionError('template_invalid', `Node "${outcomeNodeId}" is not an outcome node`);
  }
  const base = outcomeById(template, node.outcomeId);
  const floor = draft.urgencyFloor;
  const effectiveUrgency = floor === null ? base.urgency : maxUrgency(floor, base.urgency);

  const escalationReferral = draft.escalations.some((e) => {
    const target = template.outcomes.find((o) => o.id === e.escalateToOutcomeId);
    return target?.referralRequired ?? false;
  });

  return {
    ...draft,
    status: 'completed',
    currentNodeId: outcomeNodeId,
    outcome: {
      outcomeId: base.id,
      urgency: effectiveUrgency,
      baseUrgency: base.urgency,
      adviceKey: base.adviceKey,
      referralRequired: base.referralRequired || escalationReferral,
      escalated: effectiveUrgency !== base.urgency,
    },
  };
}

function moveTo(
  template: TriageTemplate,
  draft: Omit<TriageSession, 'status' | 'outcome'>,
  targetNodeId: string,
): TriageSession {
  const target = nodeById(template, targetNodeId);
  if (target.type === 'outcome') {
    return completeSession(template, draft, targetNodeId);
  }
  return { ...draft, status: 'in_progress', currentNodeId: targetNodeId, outcome: null };
}

export function startTriageSession(template: TriageTemplate): TriageSession {
  const entry = template.nodes.find((n) => n.id === template.entryNodeId);
  if (entry === undefined) {
    throw new TriageSessionError(
      'template_invalid',
      `Entry node "${template.entryNodeId}" does not exist in template "${template.id}"`,
    );
  }
  const draft: Omit<TriageSession, 'status' | 'outcome'> = {
    templateId: template.id,
    templateVersion: template.version,
    currentNodeId: template.entryNodeId,
    answers: [],
    urgencyFloor: null,
    escalations: [],
  };
  return moveTo(template, draft, template.entryNodeId);
}

function assertValidAnswer(node: QuestionNode, value: AnswerValue): void {
  const invalid = (message: string): never => {
    throw new TriageSessionError('invalid_answer', `Node "${node.id}": ${message}`);
  };

  switch (node.answerType) {
    case 'boolean':
      if (typeof value === 'boolean') return;
      return invalid('expected a boolean answer');
    case 'single': {
      if (typeof value !== 'string') return invalid('expected a string answer');
      const options = new Set((node.options ?? []).map((o) => o.value));
      if (!options.has(value)) return invalid(`unknown option "${value}"`);
      return;
    }
    case 'multi': {
      if (!Array.isArray(value)) return invalid('expected an array answer');
      if (value.length === 0) return invalid('expected at least one selected option');
      const options = new Set((node.options ?? []).map((o) => o.value));
      const seen = new Set<string>();
      for (const entry of value) {
        if (!options.has(entry)) return invalid(`unknown option "${entry}"`);
        if (seen.has(entry)) return invalid(`duplicate option "${entry}"`);
        seen.add(entry);
      }
      return;
    }
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return invalid('expected a finite number');
      }
      if (node.min !== undefined && value < node.min) {
        return invalid(`value must be between ${node.min} and ${node.max ?? '∞'}`);
      }
      if (node.max !== undefined && value > node.max) {
        return invalid(`value must be between ${node.min ?? '-∞'} and ${node.max}`);
      }
      return;
    }
  }
}

function serializeAnswer(value: AnswerValue): string {
  if (Array.isArray(value)) return value.join(',');
  return String(value);
}

function triggeredRedFlag(node: QuestionNode, value: AnswerValue): boolean {
  const redFlags = new Set(node.redFlagAnswers ?? []);
  if (redFlags.size === 0) return false;
  if (Array.isArray(value)) {
    return value.some((entry) => redFlags.has(entry));
  }
  return redFlags.has(serializeAnswer(value));
}

export function answerQuestion(
  template: TriageTemplate,
  session: TriageSession,
  value: AnswerValue,
  answeredAt?: string,
): TriageSession {
  if (session.status === 'completed') {
    throw new TriageSessionError('session_completed', 'Triage session is already completed');
  }
  const node = nodeById(template, session.currentNodeId);
  if (node.type !== 'question') {
    throw new TriageSessionError(
      'not_question_node',
      `Node "${node.id}" is not a question node (type: ${node.type})`,
    );
  }

  assertValidAnswer(node, value);

  const storedValue: AnswerValue = Array.isArray(value) ? [...value] : value;
  const record: TriageAnswerRecord =
    answeredAt === undefined
      ? { nodeId: node.id, value: storedValue }
      : { nodeId: node.id, value: storedValue, answeredAt };

  let urgencyFloor = session.urgencyFloor;
  let escalations = session.escalations;
  if (triggeredRedFlag(node, value) && node.escalateToOutcomeId !== undefined) {
    const target = outcomeById(template, node.escalateToOutcomeId);
    urgencyFloor = urgencyFloor === null ? target.urgency : maxUrgency(urgencyFloor, target.urgency);
    escalations = [
      ...escalations,
      {
        nodeId: node.id,
        answer: storedValue,
        escalateToOutcomeId: target.id,
        urgency: target.urgency,
      },
    ];
  }

  const branched =
    node.answerType === 'boolean' || node.answerType === 'single'
      ? node.next.byAnswer?.[serializeAnswer(value)]
      : undefined;
  const targetNodeId = branched ?? node.next.default;

  return moveTo(
    template,
    {
      templateId: session.templateId,
      templateVersion: session.templateVersion,
      currentNodeId: session.currentNodeId,
      answers: [...session.answers, record],
      urgencyFloor,
      escalations,
    },
    targetNodeId,
  );
}

export function advanceTriageSession(
  template: TriageTemplate,
  session: TriageSession,
): TriageSession {
  if (session.status === 'completed') {
    throw new TriageSessionError('session_completed', 'Triage session is already completed');
  }
  const node = nodeById(template, session.currentNodeId);
  if (node.type !== 'info') {
    throw new TriageSessionError(
      'not_info_node',
      `Node "${node.id}" is not an info node (type: ${node.type})`,
    );
  }

  return moveTo(
    template,
    {
      templateId: session.templateId,
      templateVersion: session.templateVersion,
      currentNodeId: session.currentNodeId,
      answers: session.answers,
      urgencyFloor: session.urgencyFloor,
      escalations: session.escalations,
    },
    node.next,
  );
}
