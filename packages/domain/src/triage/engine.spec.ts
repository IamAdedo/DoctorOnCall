import { triageTemplateSchema, type TriageTemplate } from '@doctoroncall/contracts';
import { describe, expect, it } from 'vitest';
import {
  advanceTriageSession,
  answerQuestion,
  startTriageSession,
  TriageSessionError,
} from './engine.js';
import { sampleTemplate } from './fixtures.js';

/**
 * FR-TRI-04: sessions start from a template (offline-capable, pure domain).
 * FR-TRI-05: red-flag invariant - escalation floor can never be lowered.
 * FR-TRI-06: outcomes carry urgency, advice and referral requirements.
 */
describe('FR-TRI-04/05/06 triage session engine', () => {
  it('starts a session pinned to the template id and version', () => {
    const session = startTriageSession(sampleTemplate());
    expect(session.templateId).toBe('sample-febrile');
    expect(session.templateVersion).toBe(1);
    expect(session.status).toBe('in_progress');
    expect(session.currentNodeId).toBe('fever');
    expect(session.outcome).toBeNull();
  });

  it('FR-TRI-06 completes a routine path with routine advice', () => {
    const template = sampleTemplate();
    let session = startTriageSession(template);
    session = answerQuestion(template, session, false);
    expect(session.currentNodeId).toBe('danger-signs');
    session = answerQuestion(template, session, 'none');

    expect(session.status).toBe('completed');
    expect(session.outcome).toEqual({
      outcomeId: 'routine-care',
      urgency: 'routine',
      baseUrgency: 'routine',
      adviceKey: 'advice.routine',
      referralRequired: false,
      escalated: false,
    });
    expect(session.answers).toHaveLength(2);
  });

  it('branches on a single answer to the urgent outcome', () => {
    const template = sampleTemplate();
    let session = startTriageSession(template);
    session = answerQuestion(template, session, false);
    session = answerQuestion(template, session, 'bleeding');
    expect(session.outcome?.outcomeId).toBe('urgent-care');
    expect(session.outcome?.urgency).toBe('emergency'); // red flag escalates
    expect(session.outcome?.referralRequired).toBe(true);
  });

  it('FR-TRI-05 raises the urgency floor immediately on a red flag, before completion', () => {
    const template = sampleTemplate();
    const session = answerQuestion(template, startTriageSession(template), true);

    expect(session.status).toBe('in_progress');
    expect(session.urgencyFloor).toBe('emergency');
    expect(session.escalations).toEqual([
      {
        nodeId: 'fever',
        answer: true,
        escalateToOutcomeId: 'emergency-care',
        urgency: 'emergency',
      },
    ]);
  });

  it('FR-TRI-05 never lets later answers lower an escalated urgency', () => {
    const template = sampleTemplate();
    let session = startTriageSession(template);
    session = answerQuestion(template, session, true); // red flag
    session = answerQuestion(template, session, 'none'); // benign branch

    expect(session.outcome?.baseUrgency).toBe('routine');
    expect(session.outcome?.urgency).toBe('emergency');
    expect(session.outcome?.escalated).toBe(true);
    expect(session.outcome?.referralRequired).toBe(true);
  });

  it('does not mutate the previous session (pure transitions, safe offline audit)', () => {
    const template = sampleTemplate();
    const before = startTriageSession(template);
    const after = answerQuestion(template, before, false);
    expect(before.currentNodeId).toBe('fever');
    expect(before.answers).toEqual([]);
    expect(after.currentNodeId).toBe('danger-signs');
    expect(after).not.toBe(before);
  });

  it.each([
    ['a string for a boolean question', 'fever', 'yes'],
    ['an unknown single option', 'danger-signs', 'mystery'],
  ])('rejects %s', (_label, atNode, value) => {
    const template = sampleTemplate();
    let session = startTriageSession(template);
    if (atNode === 'danger-signs') {
      session = answerQuestion(template, session, false);
    }
    expect(() => answerQuestion(template, session, value)).toThrow(TriageSessionError);
  });

  it('rejects answering a completed session', () => {
    const template = sampleTemplate();
    let session = startTriageSession(template);
    session = answerQuestion(template, session, false);
    session = answerQuestion(template, session, 'none');
    expect(() => answerQuestion(template, session, false)).toThrow(/completed/);
  });

  describe('info nodes, multi and number questions', () => {
    const template: TriageTemplate = triageTemplateSchema.parse({
      id: 'shape-sample',
      name: 'Shape sample',
      version: 3,
      status: 'published',
      defaultLocale: 'en',
      entryNodeId: 'intro',
      nodes: [
        { id: 'intro', type: 'info', promptKey: 'intro', next: 'symptoms' },
        {
          id: 'symptoms',
          type: 'question',
          promptKey: 'symptoms',
          answerType: 'multi',
          options: [
            { value: 'cough', labelKey: 'sym.cough' },
            { value: 'fever-symptom', labelKey: 'sym.fever' },
          ],
          next: { default: 'temp' },
          redFlagAnswers: ['fever-symptom'],
          escalateToOutcomeId: 'emergency-care',
        },
        {
          id: 'temp',
          type: 'question',
          promptKey: 'temp',
          answerType: 'number',
          min: 35,
          max: 42,
          next: { default: 'end' },
        },
        { id: 'end', type: 'outcome', outcomeId: 'routine-care' },
      ],
      outcomes: [
        { id: 'emergency-care', urgency: 'emergency', adviceKey: 'advice.emergency', referralRequired: true },
        { id: 'routine-care', urgency: 'routine', adviceKey: 'advice.routine', referralRequired: false },
      ],
    });

    it('requires advance() at info nodes and forbids answering them', () => {
      const session = startTriageSession(template);
      expect(() => answerQuestion(template, session, true)).toThrow(/question/);
      const advanced = advanceTriageSession(template, session);
      expect(advanced.currentNodeId).toBe('symptoms');
      expect(() => advanceTriageSession(template, advanced)).toThrow(/info/);
    });

    it('rejects empty, duplicated and unknown multi answers', () => {
      const atSymptoms = advanceTriageSession(template, startTriageSession(template));
      expect(() => answerQuestion(template, atSymptoms, [])).toThrow(TriageSessionError);
      expect(() => answerQuestion(template, atSymptoms, ['cough', 'cough'])).toThrow(
        TriageSessionError,
      );
      expect(() => answerQuestion(template, atSymptoms, ['mystery'])).toThrow(TriageSessionError);
    });

    it('flags a multi red flag when any selected option is a red flag', () => {
      let session = advanceTriageSession(template, startTriageSession(template));
      session = answerQuestion(template, session, ['cough', 'fever-symptom']);
      expect(session.escalations).toHaveLength(1);
      expect(session.urgencyFloor).toBe('emergency');
    });

    it('enforces numeric bounds and rejects NaN', () => {
      let session = advanceTriageSession(template, startTriageSession(template));
      session = answerQuestion(template, session, ['cough']);
      expect(() => answerQuestion(template, session, 50)).toThrow(/between/);
      expect(() => answerQuestion(template, session, Number.NaN)).toThrow(TriageSessionError);
      const done = answerQuestion(template, session, 38.5);
      expect(done.status).toBe('completed');
      expect(done.outcome?.urgency).toBe('routine');
    });
  });
});
