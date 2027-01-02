import { describe, expect, it } from 'vitest';
import {
  answerTriageRequestSchema,
  publishTriageTemplateRequestSchema,
  startTriageSessionRequestSchema,
  triageSessionDetailSchema,
  triageSessionResponseSchema,
} from './triage-session.js';

/**
 * FR-TRI-03/04/06: publish requests, session start/answer requests, session views.
 */
describe('FR-TRI session contracts', () => {
  const template = {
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
        next: { default: 'end-routine' },
        redFlagAnswers: ['true'],
        escalateToOutcomeId: 'emergency-care',
      },
      { id: 'end-routine', type: 'outcome', outcomeId: 'routine-care' },
    ],
    outcomes: [
      { id: 'emergency-care', urgency: 'emergency', adviceKey: 'advice.emergency', referralRequired: true },
      { id: 'routine-care', urgency: 'routine', adviceKey: 'advice.routine', referralRequired: false },
    ],
  };

  it('accepts a publish request with catalogs and required locales', () => {
    const result = publishTriageTemplateRequestSchema.safeParse({
      template,
      catalogs: { en: { 'fever.prompt': 'Fever?', 'advice.routine': 'Rest.', 'advice.emergency': 'Go now.' } },
      requiredLocales: ['en'],
    });
    expect(result.success).toBe(true);
  });

  it('rejects a publish request without required locales', () => {
    const result = publishTriageTemplateRequestSchema.safeParse({
      template,
      catalogs: {},
      requiredLocales: [],
    });
    expect(result.success).toBe(false);
  });

  it('accepts a session start with or without a pinned version', () => {
    expect(startTriageSessionRequestSchema.safeParse({ templateId: 'adult-febrile' }).success).toBe(true);
    expect(
      startTriageSessionRequestSchema.safeParse({
        templateId: 'adult-febrile',
        templateVersion: 2,
        patientId: 'pat_1',
      }).success,
    ).toBe(true);
    expect(
      startTriageSessionRequestSchema.safeParse({ templateId: 'adult-febrile', templateVersion: 0 })
        .success,
    ).toBe(false);
  });

  it('describes a completed session response with its effective outcome', () => {
    const session = {
      id: 'session_1',
      patientId: 'pat_1',
      templateId: 'adult-febrile',
      templateVersion: 1,
      status: 'completed',
      currentNodeId: 'end-routine',
      urgencyFloor: 'emergency',
      answerCount: 1,
      outcome: {
        outcomeId: 'routine-care',
        urgency: 'emergency',
        baseUrgency: 'routine',
        adviceKey: 'advice.routine',
        referralRequired: true,
        escalated: true,
      },
    };
    expect(triageSessionResponseSchema.safeParse(session).success).toBe(true);
    expect(
      triageSessionResponseSchema.safeParse({
        ...session,
        outcome: { ...session.outcome, urgency: 'whenever' },
      }).success,
    ).toBe(false);
  });

  it('describes session detail with typed answers in sequence', () => {
    const detail = {
      id: 'session_1',
      patientId: null,
      templateId: 'adult-febrile',
      templateVersion: 1,
      status: 'in_progress',
      currentNodeId: 'end-routine',
      urgencyFloor: null,
      answerCount: 0,
      outcome: null,
      answers: [{ nodeId: 'fever', value: true, sequence: 0 }],
    };
    expect(triageSessionDetailSchema.safeParse(detail).success).toBe(true);
    expect(
      triageSessionDetailSchema.safeParse({
        ...detail,
        answers: [{ nodeId: 'fever', value: true }],
      }).success,
    ).toBe(false);
  });

  it('accepts scalar and multi answers, rejecting object values', () => {
    expect(answerTriageRequestSchema.safeParse({ value: true }).success).toBe(true);
    expect(answerTriageRequestSchema.safeParse({ value: 'bleeding' }).success).toBe(true);
    expect(answerTriageRequestSchema.safeParse({ value: 38.5 }).success).toBe(true);
    expect(answerTriageRequestSchema.safeParse({ value: ['a', 'b'] }).success).toBe(true);
    expect(answerTriageRequestSchema.safeParse({ value: { nested: true } }).success).toBe(false);
  });
});
