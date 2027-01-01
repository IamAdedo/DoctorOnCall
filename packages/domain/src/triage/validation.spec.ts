import type { TriageTemplate } from '@doctoroncall/contracts';
import { describe, expect, it } from 'vitest';
import { sampleCatalogs, sampleLocales, sampleTemplate } from './fixtures.js';
import {
  publishTriageTemplate,
  retireTriageTemplate,
  TriageTemplateInvalidError,
  validateTriageTemplate,
  type TemplateValidationErrorCode,
} from './validation.js';

function codes(template: TriageTemplate, catalogs = sampleCatalogs): TemplateValidationErrorCode[] {
  return validateTriageTemplate(template, catalogs, [...sampleLocales]).errors.map((e) => e.code);
}

function mutate(fn: (template: TriageTemplate) => void): TriageTemplate {
  const template = sampleTemplate();
  fn(template);
  return template;
}

/**
 * FR-TRI-02: template validation. FR-TRI-03: immutable published versions.
 */
describe('FR-TRI-02 triage template validation', () => {
  it('accepts the sample template with complete translations', () => {
    const result = validateTriageTemplate(sampleTemplate(), sampleCatalogs, [...sampleLocales]);
    expect(result).toEqual({ valid: true, errors: [] });
  });

  it('is insensitive to node/outcome ordering', () => {
    const shuffled = mutate((t) => {
      t.nodes.reverse();
      t.outcomes.reverse();
    });
    expect(codes(shuffled)).toEqual([]);
  });

  it.each([
    ['duplicate_node_id', (t: TriageTemplate) => { t.nodes.push(structuredClone(t.nodes[0]!)); }],
    ['duplicate_outcome_id', (t: TriageTemplate) => { t.outcomes.push(structuredClone(t.outcomes[0]!)); }],
    ['entry_node_missing', (t: TriageTemplate) => { t.entryNodeId = 'nope'; }],
    ['unknown_next_node', (t: TriageTemplate) => { (t.nodes[0] as { next: { default: string } }).next.default = 'nope'; }],
    ['unknown_outcome', (t: TriageTemplate) => { (t.nodes[2] as { outcomeId: string }).outcomeId = 'nope'; }],
    ['unknown_escalation_outcome', (t: TriageTemplate) => { (t.nodes[0] as { escalateToOutcomeId: string }).escalateToOutcomeId = 'nope'; }],
    ['unreachable_node', (t: TriageTemplate) => { t.nodes.push({ id: 'orphan', type: 'info', promptKey: 'fever.prompt', next: 'end-routine' }); }],
    ['duplicate_option_value', (t: TriageTemplate) => { (t.nodes[1] as { options: { value: string; labelKey: string }[] }).options.push({ value: 'bleeding', labelKey: 'danger.bleeding' }); }],
    ['invalid_branch_answer', (t: TriageTemplate) => { (t.nodes[1] as { next: { byAnswer: Record<string, string> } }).next.byAnswer = { mystery: 'end-urgent' }; }],
    ['invalid_red_flag_answer', (t: TriageTemplate) => { (t.nodes[0] as { redFlagAnswers: string[] }).redFlagAnswers = ['maybe']; }],
  ])('reports %s', (expected, arrange) => {
    expect(codes(mutate(arrange))).toContain(expected);
  });

  it('reports a cycle in the graph', () => {
    const cyclic = mutate((t) => {
      (t.nodes[1] as { next: { default: string } }).next.default = 'fever';
    });
    expect(codes(cyclic)).toContain('cycle_detected');
  });

  it('reports a non-terminating path', () => {
    const looping = mutate((t) => {
      (t.nodes[1] as { next: { default: string; byAnswer?: Record<string, string> } }).next = {
        default: 'danger-signs',
      };
    });
    const result = validateTriageTemplate(looping, sampleCatalogs, [...sampleLocales]);
    expect(result.valid).toBe(false);
    expect(codes(looping)).toContain('non_terminating_path');
  });

  it('requires red-flag escalations to target an emergency outcome', () => {
    const wrong = mutate((t) => {
      (t.nodes[0] as { escalateToOutcomeId: string }).escalateToOutcomeId = 'urgent-care';
    });
    expect(codes(wrong)).toContain('escalation_not_emergency');
  });

  it('forbids byAnswer branching on multi-answer questions', () => {
    const wrong = mutate((t) => {
      const node = t.nodes[1] as { answerType: string; next: { byAnswer?: Record<string, string> } };
      node.answerType = 'multi';
      node.next.byAnswer = { bleeding: 'end-urgent' };
    });
    expect(codes(wrong)).toContain('by_answer_not_allowed');
  });

  it('forbids red-flag answers on number questions (v1)', () => {
    const wrong = mutate((t) => {
      const node = t.nodes[0] as { answerType: string };
      node.answerType = 'number';
    });
    expect(codes(wrong)).toContain('invalid_red_flag_answer');
  });

  it('reports missing translations with locale and key', () => {
    const catalogs: Record<string, Record<string, string>> = structuredClone(sampleCatalogs);
    delete catalogs.ha!['danger.prompt'];
    const result = validateTriageTemplate(sampleTemplate(), catalogs, [...sampleLocales]);
    expect(result.errors).toContainEqual(
      expect.objectContaining({ code: 'missing_translation', locale: 'ha', key: 'danger.prompt' }),
    );
  });

  it('reports blank translations', () => {
    const catalogs = structuredClone(sampleCatalogs);
    catalogs.en['advice.routine'] = '   ';
    expect(codes(sampleTemplate(), catalogs)).toContain('empty_translation');
  });
});

describe('FR-TRI-03 publish / retire immutable versions', () => {
  it('publishes a deep-frozen clone and leaves the draft untouched', () => {
    const draft = sampleTemplate();
    const published = publishTriageTemplate(draft, sampleCatalogs, [...sampleLocales]);

    expect(published.status).toBe('published');
    expect(draft.status).toBe('draft');
    expect(Object.isFrozen(published)).toBe(true);
    expect(Object.isFrozen(published.nodes)).toBe(true);
    expect(() => {
      'use strict';
      (published as { status: string }).status = 'draft';
    }).toThrow(TypeError);
  });

  it('refuses to publish an invalid template and carries every error', () => {
    const invalid = mutate((t) => {
      t.entryNodeId = 'nope';
    });
    let thrown: unknown;
    try {
      publishTriageTemplate(invalid, sampleCatalogs, [...sampleLocales]);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(TriageTemplateInvalidError);
    expect((thrown as TriageTemplateInvalidError).errors.map((e) => e.code)).toContain(
      'entry_node_missing',
    );
  });

  it('retires a published template and rejects retiring a draft', () => {
    const published = publishTriageTemplate(sampleTemplate(), sampleCatalogs, [...sampleLocales]);
    expect(retireTriageTemplate(published).status).toBe('retired');
    expect(() => retireTriageTemplate(sampleTemplate())).toThrow(/published/);
  });
});
