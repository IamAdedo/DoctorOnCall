import { triageTemplateSchema, type TriageTemplate } from '@doctoroncall/contracts';

/**
 * Test fixture template (NOT clinical content - a structural sample used by specs).
 * Real clinical templates are authored content requiring medical-lead sign-off (PRD 12.2).
 */
export function sampleTemplate(): TriageTemplate {
  return triageTemplateSchema.parse({
    id: 'sample-febrile',
    name: 'Sample febrile screen',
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
  });
}

export const sampleCatalogs = {
  en: {
    'fever.prompt': 'Do you have a fever now?',
    'danger.prompt': 'Are you experiencing any of these?',
    'danger.bleeding': 'Bleeding',
    'danger.none': 'None of these',
    'advice.emergency': 'Seek emergency care now.',
    'advice.urgent': 'See a clinician urgently.',
    'advice.routine': 'Routine care is appropriate.',
  },
  ha: {
    'fever.prompt': 'Kuna da zazzabi yanzu?',
    'danger.prompt': 'Kuna fuskantar daya daga wadannan?',
    'danger.bleeding': 'Zubar jini',
    'danger.none': 'Babu daya daga cikinsu',
    'advice.emergency': 'Nemi kulawar gaggawa yanzu.',
    'advice.urgent': 'Ga likita cikin gaggawa.',
    'advice.routine': 'Kulawar yau da kullun ta dace.',
  },
};

export const sampleLocales = ['en', 'ha'] as const;
