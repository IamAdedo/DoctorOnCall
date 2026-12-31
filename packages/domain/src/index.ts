export { classifySms } from './sms/segmentation.js';
export type { SmsClassification, SmsEncoding } from './sms/segmentation.js';
export {
  publishTriageTemplate,
  retireTriageTemplate,
  TriageTemplateInvalidError,
  TriageTemplateStateError,
  validateTriageTemplate,
} from './triage/validation.js';
export {
  advanceTriageSession,
  answerQuestion,
  maxUrgency,
  startTriageSession,
  TriageSessionError,
  URGENCY_ORDER,
} from './triage/engine.js';
export type {
  EffectiveOutcome,
  RedFlagEscalation,
  TriageAnswerRecord,
  TriageSession,
  TriageSessionErrorCode,
} from './triage/engine.js';
export type {
  TemplateValidationError,
  TemplateValidationErrorCode,
  TemplateValidationResult,
  TranslationCatalogs,
} from './triage/validation.js';
