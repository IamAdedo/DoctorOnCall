import type {
  QuestionNode,
  TriageNode,
  TriageOutcome,
  TriageTemplate,
} from '@doctoroncall/contracts';

/**
 * Template validation (FR-TRI-02) and immutable publishing (FR-TRI-03).
 *
 * The contracts package validates *shape*; this module validates *graph semantics*:
 * unique ids, existing references, reachability, acyclicity, termination at an outcome,
 * valid branch/red-flag answers, emergency escalation targets, and complete translations.
 */

export type TranslationCatalogs = Record<string, Record<string, string>>;

export type TemplateValidationErrorCode =
  | 'duplicate_node_id'
  | 'duplicate_outcome_id'
  | 'entry_node_missing'
  | 'unknown_next_node'
  | 'unknown_outcome'
  | 'unknown_escalation_outcome'
  | 'unreachable_node'
  | 'cycle_detected'
  | 'non_terminating_path'
  | 'escalation_not_emergency'
  | 'invalid_red_flag_answer'
  | 'invalid_branch_answer'
  | 'by_answer_not_allowed'
  | 'duplicate_option_value'
  | 'missing_translation'
  | 'empty_translation';

export interface TemplateValidationError {
  readonly code: TemplateValidationErrorCode;
  readonly message: string;
  readonly nodeId?: string;
  readonly outcomeId?: string;
  readonly key?: string;
  readonly locale?: string;
}

export interface TemplateValidationResult {
  readonly valid: boolean;
  readonly errors: readonly TemplateValidationError[];
}

export class TriageTemplateInvalidError extends Error {
  readonly errors: readonly TemplateValidationError[];

  constructor(errors: readonly TemplateValidationError[]) {
    super(
      `Triage template is invalid (${errors.length} error(s)): ${errors
        .map((e) => e.code)
        .join(', ')}`,
    );
    this.name = 'TriageTemplateInvalidError';
    this.errors = errors;
  }
}

export class TriageTemplateStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TriageTemplateStateError';
  }
}

function edgesOf(node: TriageNode): string[] {
  switch (node.type) {
    case 'question':
      return [node.next.default, ...Object.values(node.next.byAnswer ?? {})];
    case 'info':
      return [node.next];
    case 'outcome':
      return [];
  }
}

/** Serialized answers that are valid branch keys / red-flag answers for a question. */
function validSerializedAnswers(node: QuestionNode): ReadonlySet<string> {
  switch (node.answerType) {
    case 'boolean':
      return new Set(['true', 'false']);
    case 'single':
    case 'multi':
      return new Set((node.options ?? []).map((o) => o.value));
    case 'number':
      // Numeric red flags / equality branching are not supported in v1 (PRD 7.5):
      // use a boolean companion question instead.
      return new Set();
  }
}

function collectTranslationKeys(template: TriageTemplate): string[] {
  const keys = new Set<string>();
  for (const node of template.nodes) {
    if (node.type === 'question' || node.type === 'info') {
      keys.add(node.promptKey);
    }
    if (node.type === 'question') {
      for (const option of node.options ?? []) {
        keys.add(option.labelKey);
      }
    }
  }
  for (const outcome of template.outcomes) {
    keys.add(outcome.adviceKey);
  }
  return [...keys];
}

export function validateTriageTemplate(
  template: TriageTemplate,
  catalogs: TranslationCatalogs,
  requiredLocales: readonly string[],
): TemplateValidationResult {
  const errors: TemplateValidationError[] = [];
  const fail = (error: TemplateValidationError): void => {
    errors.push(error);
  };

  // --- unique ids -----------------------------------------------------------
  const nodesById = new Map<string, TriageNode>();
  for (const node of template.nodes) {
    if (nodesById.has(node.id)) {
      fail({ code: 'duplicate_node_id', message: `Duplicate node id "${node.id}"`, nodeId: node.id });
    } else {
      nodesById.set(node.id, node);
    }
  }
  const outcomesById = new Map<string, TriageOutcome>();
  for (const outcome of template.outcomes) {
    if (outcomesById.has(outcome.id)) {
      fail({
        code: 'duplicate_outcome_id',
        message: `Duplicate outcome id "${outcome.id}"`,
        outcomeId: outcome.id,
      });
    } else {
      outcomesById.set(outcome.id, outcome);
    }
  }

  // --- entry ----------------------------------------------------------------
  const entryExists = nodesById.has(template.entryNodeId);
  if (!entryExists) {
    fail({
      code: 'entry_node_missing',
      message: `Entry node "${template.entryNodeId}" does not exist`,
      nodeId: template.entryNodeId,
    });
  }

  // --- references and per-question checks -----------------------------------
  for (const node of template.nodes) {
    for (const target of edgesOf(node)) {
      if (!nodesById.has(target)) {
        fail({
          code: 'unknown_next_node',
          message: `Node "${node.id}" points to unknown node "${target}"`,
          nodeId: node.id,
        });
      }
    }

    if (node.type === 'outcome' && !outcomesById.has(node.outcomeId)) {
      fail({
        code: 'unknown_outcome',
        message: `Node "${node.id}" references unknown outcome "${node.outcomeId}"`,
        nodeId: node.id,
        outcomeId: node.outcomeId,
      });
    }

    if (node.type === 'question') {
      const validAnswers = validSerializedAnswers(node);

      const seenOptions = new Set<string>();
      for (const option of node.options ?? []) {
        if (seenOptions.has(option.value)) {
          fail({
            code: 'duplicate_option_value',
            message: `Node "${node.id}" repeats option "${option.value}"`,
            nodeId: node.id,
          });
        }
        seenOptions.add(option.value);
      }

      if (node.next.byAnswer !== undefined) {
        if (node.answerType === 'multi' || node.answerType === 'number') {
          fail({
            code: 'by_answer_not_allowed',
            message: `Node "${node.id}" (${node.answerType}) cannot branch by answer`,
            nodeId: node.id,
          });
        } else {
          for (const answer of Object.keys(node.next.byAnswer)) {
            if (!validAnswers.has(answer)) {
              fail({
                code: 'invalid_branch_answer',
                message: `Node "${node.id}" branches on unknown answer "${answer}"`,
                nodeId: node.id,
              });
            }
          }
        }
      }

      for (const answer of node.redFlagAnswers ?? []) {
        if (!validAnswers.has(answer)) {
          fail({
            code: 'invalid_red_flag_answer',
            message: `Node "${node.id}" has invalid red-flag answer "${answer}"`,
            nodeId: node.id,
          });
        }
      }

      if (node.escalateToOutcomeId !== undefined) {
        const escalation = outcomesById.get(node.escalateToOutcomeId);
        if (escalation === undefined) {
          fail({
            code: 'unknown_escalation_outcome',
            message: `Node "${node.id}" escalates to unknown outcome "${node.escalateToOutcomeId}"`,
            nodeId: node.id,
            outcomeId: node.escalateToOutcomeId,
          });
        } else if (
          node.redFlagAnswers !== undefined &&
          node.redFlagAnswers.length > 0 &&
          escalation.urgency !== 'emergency'
        ) {
          fail({
            code: 'escalation_not_emergency',
            message: `Node "${node.id}" red flags must escalate to an emergency outcome`,
            nodeId: node.id,
            outcomeId: escalation.id,
          });
        }
      }
    }
  }

  // --- reachability from entry ----------------------------------------------
  const reachable = new Set<string>();
  if (entryExists) {
    const stack = [template.entryNodeId];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (reachable.has(id)) continue;
      reachable.add(id);
      const node = nodesById.get(id);
      if (node !== undefined) {
        for (const target of edgesOf(node)) {
          if (nodesById.has(target)) stack.push(target);
        }
      }
    }
    for (const node of template.nodes) {
      if (!reachable.has(node.id)) {
        fail({
          code: 'unreachable_node',
          message: `Node "${node.id}" is not reachable from the entry node`,
          nodeId: node.id,
        });
      }
    }
  }

  // --- cycles (DFS colours) ---------------------------------------------------
  const WHITE = 0;
  const GREY = 1;
  const BLACK = 2;
  const colour = new Map<string, number>(template.nodes.map((n) => [n.id, WHITE]));
  const visit = (id: string): void => {
    colour.set(id, GREY);
    const node = nodesById.get(id);
    if (node !== undefined) {
      for (const target of edgesOf(node)) {
        if (!nodesById.has(target)) continue;
        const targetColour = colour.get(target) ?? WHITE;
        if (targetColour === GREY) {
          fail({
            code: 'cycle_detected',
            message: `Cycle detected involving node "${target}"`,
            nodeId: target,
          });
        } else if (targetColour === WHITE) {
          visit(target);
        }
      }
    }
    colour.set(id, BLACK);
  };
  for (const node of template.nodes) {
    if (colour.get(node.id) === WHITE) visit(node.id);
  }

  // --- termination: every node must reach an outcome node ----------------------
  const canTerminate = new Set<string>();
  const reverse = new Map<string, string[]>();
  for (const node of template.nodes) {
    for (const target of edgesOf(node)) {
      const list = reverse.get(target) ?? [];
      list.push(node.id);
      reverse.set(target, list);
    }
  }
  const seedStack: string[] = [];
  for (const node of template.nodes) {
    if (node.type === 'outcome') seedStack.push(node.id);
  }
  while (seedStack.length > 0) {
    const id = seedStack.pop()!;
    if (canTerminate.has(id)) continue;
    canTerminate.add(id);
    for (const predecessor of reverse.get(id) ?? []) {
      seedStack.push(predecessor);
    }
  }
  for (const node of template.nodes) {
    if (!canTerminate.has(node.id)) {
      fail({
        code: 'non_terminating_path',
        message: `Node "${node.id}" can never reach an outcome`,
        nodeId: node.id,
      });
    }
  }

  // --- translations ------------------------------------------------------------
  const keys = collectTranslationKeys(template);
  for (const locale of requiredLocales) {
    const catalog = catalogs[locale] ?? {};
    for (const key of keys) {
      const value = catalog[key];
      if (value === undefined) {
        fail({
          code: 'missing_translation',
          message: `Missing "${locale}" translation for "${key}"`,
          key,
          locale,
        });
      } else if (value.trim() === '') {
        fail({
          code: 'empty_translation',
          message: `Blank "${locale}" translation for "${key}"`,
          key,
          locale,
        });
      }
    }
  }

  errors.sort((a, b) => {
    const ka = [a.code, a.nodeId ?? '', a.outcomeId ?? '', a.key ?? '', a.locale ?? ''].join('|');
    const kb = [b.code, b.nodeId ?? '', b.outcomeId ?? '', b.key ?? '', b.locale ?? ''].join('|');
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });

  return { valid: errors.length === 0, errors };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

function frozenCloneWithStatus(template: TriageTemplate, status: TriageTemplate['status']): TriageTemplate {
  // Templates are plain JSON data by construction (contracts), so a JSON clone is exact.
  const clone = JSON.parse(JSON.stringify(template)) as TriageTemplate;
  clone.status = status;
  return deepFreeze(clone);
}

/**
 * Publishes an immutable, deep-frozen version of a template (FR-TRI-03).
 * Throws {@link TriageTemplateInvalidError} when validation fails.
 */
export function publishTriageTemplate(
  template: TriageTemplate,
  catalogs: TranslationCatalogs,
  requiredLocales: readonly string[],
): TriageTemplate {
  const { valid, errors } = validateTriageTemplate(template, catalogs, requiredLocales);
  if (!valid) {
    throw new TriageTemplateInvalidError(errors);
  }
  return frozenCloneWithStatus(template, 'published');
}

/** Retires a published template, returning a new frozen version (FR-TRI-03). */
export function retireTriageTemplate(template: TriageTemplate): TriageTemplate {
  if (template.status !== 'published') {
    throw new TriageTemplateStateError(
      `Only a published template can be retired (current status: ${template.status})`,
    );
  }
  return frozenCloneWithStatus(template, 'retired');
}
