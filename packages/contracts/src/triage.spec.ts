import { describe, expect, it } from 'vitest';
import { triageTemplateSchema } from './triage.js';

/**
 * FR-TRI-01: triage templates are authored as JSON with nodes, answer types,
 * branching, red-flag rules and outcomes.
 */
describe('FR-TRI-01 triage template schema', () => {
  const validTemplate = {
    id: 'adult-febrile',
    name: 'Adult febrile illness',
    version: 1,
    status: 'draft',
    defaultLocale: 'en',
    entryNodeId: 'fever',
    nodes: [
      {
        id: 'fever',
        type: 'question',
        promptKey: 'fever.prompt',
        answerType: 'boolean',
        next: { default: 'danger-signs' },
        redFlagAnswers: ['true'],
        escalateToOutcomeId: 'emergency-care',
      },
      {
        id: 'danger-signs',
        type: 'question',
        promptKey: 'danger.prompt',
        answerType: 'single',
        options: [
          { value: 'bleeding', labelKey: 'danger.bleeding' },
          { value: 'none', labelKey: 'danger.none' },
        ],
        next: { default: 'end-routine', byAnswer: { bleeding: 'end-urgent' } },
        redFlagAnswers: ['bleeding'],
        escalateToOutcomeId: 'emergency-care',
      },
      { id: 'end-urgent', type: 'outcome', outcomeId: 'urgent-care' },
      { id: 'end-routine', type: 'outcome', outcomeId: 'routine-care' },
    ],
    outcomes: [
      { id: 'emergency-care', urgency: 'emergency', adviceKey: 'advice.emergency', referralRequired: true },
      { id: 'urgent-care', urgency: 'urgent', adviceKey: 'advice.urgent', referralRequired: true },
      { id: 'routine-care', urgency: 'routine', adviceKey: 'advice.routine', referralRequired: false },
    ],
  };

  it('accepts a well-formed template', () => {
    const result = triageTemplateSchema.safeParse(validTemplate);
    expect(result.success).toBe(true);
  });

  it('rejects an unknown urgency', () => {
    const broken = structuredClone(validTemplate);
    broken.outcomes[0]!.urgency = 'whenever' as never;
    const result = triageTemplateSchema.safeParse(broken);
    expect(result.success).toBe(false);
  });

  it('rejects a version below 1', () => {
    const broken = structuredClone(validTemplate);
    broken.version = 0;
    expect(triageTemplateSchema.safeParse(broken).success).toBe(false);
  });

  it('rejects a single-answer question without options', () => {
    const broken = structuredClone(validTemplate);
    delete (broken.nodes[1] as { options?: unknown }).options;
    expect(triageTemplateSchema.safeParse(broken).success).toBe(false);
  });

  it('rejects red-flag answers without an escalation outcome', () => {
    const broken = structuredClone(validTemplate);
    delete (broken.nodes[0] as { escalateToOutcomeId?: unknown }).escalateToOutcomeId;
    const result = triageTemplateSchema.safeParse(broken);
    expect(result.success).toBe(false);
  });

  it('rejects min greater than max on a numeric question', () => {
    const broken = structuredClone(validTemplate);
    (broken.nodes[0] as Record<string, unknown>).answerType = 'number';
    (broken.nodes[0] as Record<string, unknown>).min = 40;
    (broken.nodes[0] as Record<string, unknown>).max = 36;
    expect(triageTemplateSchema.safeParse(broken).success).toBe(false);
  });

  it('rejects unknown top-level fields (strict shape)', () => {
    const broken = { ...validTemplate, surprise: true };
    expect(triageTemplateSchema.safeParse(broken).success).toBe(false);
  });
});
