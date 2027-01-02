export {
  evaluateLoginAttempt,
  initialLoginLockoutState,
  LOGIN_LOCK_MS,
  LOGIN_MAX_FAILED_ATTEMPTS,
  recordFailedLogin,
  recordSuccessfulLogin,
} from './auth/login.js';
export type { LoginLockoutState } from './auth/login.js';
export {
  evaluateOtpRequestQuota,
  issueOtp,
  OTP_MAX_ATTEMPTS,
  OTP_TTL_MS,
  OtpError,
  verifyOtp,
} from './auth/otp.js';
export type { OtpChallenge, OtpDigestFn, OtpQuotaResult, OtpVerifyStatus } from './auth/otp.js';
export { InvalidPhoneError, normalizePhone } from './auth/phone.js';
export {
  ACCESS_TOKEN_TTL_MS,
  evaluateRefreshPresentation,
  isAccessTokenExpired,
  issueAccessToken,
  RefreshTokenError,
  revokeRefreshFamily,
  rotateRefreshToken,
} from './auth/tokens.js';
export type {
  AccessTokenSketch,
  RefreshPresentation,
  RefreshTokenRecord,
  RefreshTokenStatus,
} from './auth/tokens.js';
export {
  ConsentError,
  evaluateConsent,
  grantConsent,
  hasChannelConsent,
  withdrawConsent,
} from './access/consent.js';
export type {
  ConsentPurpose,
  ConsentRecord,
  GrantConsentInput,
  MessagingChannel,
} from './access/consent.js';
export { ALL_PERMISSIONS, ALL_ROLES, decideAccess } from './access/rbac.js';
export type { AccessDecision, Permission } from './access/rbac.js';
export {
  createFeatureFlag,
  evaluateFeatureFlag,
  FeatureFlagError,
  rolloutBucket,
} from './flags/flags.js';
export type { FlagEvaluationContext } from './flags/flags.js';
export {
  findDuplicateCandidates,
  normalizeNameForMatch,
  scoreIdentityMatch,
} from './patients/dedupe.js';
export type {
  DuplicateCandidate,
  DuplicateVerdict,
  IdentityMatch,
  PatientIdentityInput,
  StoredPatientIdentity,
} from './patients/dedupe.js';
export {
  assertTransition,
  canTransitionConsultation,
  ConsultationTransitionError,
  isTerminalConsultationStatus,
  nextStatusAfterMessage,
} from './consultations/lifecycle.js';
export {
  ACTIVE_QUEUE_STATUSES,
  compareQueueItems,
  sortConsultationQueue,
} from './consultations/queue.js';
export type { QueueItem } from './consultations/queue.js';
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
