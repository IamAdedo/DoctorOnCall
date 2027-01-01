import { roleSchema, type Role } from '@doctoroncall/contracts';

/**
 * Role-based access policy (FR-AUTH-05, PRD 11.3).
 *
 * Deny-by-default: anything not listed for a role is denied. `masked` means the
 * API layer may serve the resource with PHI redacted; `approval_required` means
 * a supervisor approval workflow must complete first. Organisation scoping
 * (which clinic/lab/pharmacy a user belongs to) is enforced by the API layer
 * on top of these role capabilities - this matrix answers "may this role ever
 * do this?", the repository layer answers "on this organisation's data?".
 */

export const ALL_ROLES: readonly Role[] = roleSchema.options;

export const ALL_PERMISSIONS = [
  'patient:read',
  'patient:create',
  'patient:update',
  'patient:delete',
  'consultation:read',
  'consultation:create',
  'consultation:update',
  'prescription:read',
  'prescription:issue',
  'prescription:dispense',
  'lab_order:read',
  'lab_order:create',
  'lab_order:update',
  'lab_order:verify',
  'pharmacy_order:read',
  'pharmacy_order:create',
  'pharmacy_order:update',
  'triage_template:read',
  'triage_template:create',
  'triage_template:update',
  'triage_template:publish',
  'organisation:read',
  'organisation:create',
  'organisation:update',
  'feature_flag:read',
  'feature_flag:update',
  'audit_log:read',
  'data_export:create',
] as const;

export type Permission = (typeof ALL_PERMISSIONS)[number];

export type AccessDecision = 'allow' | 'deny' | 'masked' | 'approval_required';

const MATRIX: Record<Role, Partial<Record<Permission, AccessDecision>>> = {
  patient: {
    'patient:read': 'allow',
    'patient:create': 'allow',
    'patient:update': 'allow',
    'consultation:read': 'allow',
    'consultation:create': 'allow',
    'prescription:read': 'allow',
    'lab_order:read': 'allow',
    'pharmacy_order:read': 'allow',
  },
  clinician: {
    'patient:read': 'allow',
    'patient:create': 'allow',
    'patient:update': 'allow',
    'consultation:read': 'allow',
    'consultation:create': 'allow',
    'consultation:update': 'allow',
    'prescription:read': 'allow',
    'prescription:issue': 'allow',
    'lab_order:read': 'allow',
    'lab_order:create': 'allow',
    'pharmacy_order:read': 'allow',
    'triage_template:read': 'allow',
  },
  clinic_admin: {
    'patient:read': 'allow',
    'patient:create': 'allow',
    'patient:update': 'allow',
    'consultation:read': 'allow',
    'prescription:read': 'allow',
    'lab_order:read': 'allow',
    'triage_template:read': 'allow',
    'organisation:read': 'allow',
    'organisation:create': 'allow',
    'organisation:update': 'allow',
    'feature_flag:read': 'allow',
    'feature_flag:update': 'allow',
    'audit_log:read': 'allow',
    'data_export:create': 'allow',
  },
  program_admin: {
    'triage_template:read': 'allow',
    'organisation:read': 'allow',
    'organisation:create': 'allow',
    'organisation:update': 'allow',
    'feature_flag:read': 'allow',
    'feature_flag:update': 'allow',
    'audit_log:read': 'allow',
    'data_export:create': 'allow',
  },
  lab_partner: {
    'consultation:read': 'allow',
    'prescription:read': 'allow',
    'lab_order:read': 'allow',
    'lab_order:update': 'allow',
    'lab_order:verify': 'allow',
    'audit_log:read': 'allow',
  },
  pharmacist: {
    'consultation:read': 'allow',
    'prescription:read': 'allow',
    'prescription:dispense': 'allow',
    'pharmacy_order:read': 'allow',
    'pharmacy_order:create': 'allow',
    'pharmacy_order:update': 'allow',
    'audit_log:read': 'allow',
  },
  finance: {
    'prescription:read': 'allow',
    'lab_order:read': 'allow',
    'pharmacy_order:read': 'allow',
    'audit_log:read': 'allow',
    'data_export:create': 'allow',
  },
  support: {
    'patient:read': 'approval_required',
    'consultation:read': 'masked',
    'prescription:read': 'masked',
    'lab_order:read': 'masked',
    'pharmacy_order:read': 'masked',
    'organisation:read': 'approval_required',
    'audit_log:read': 'allow',
  },
  auditor: {
    'consultation:read': 'masked',
    'prescription:read': 'masked',
    'lab_order:read': 'masked',
    'pharmacy_order:read': 'masked',
    'audit_log:read': 'allow',
  },
  sysadmin: {
    'triage_template:read': 'allow',
    'triage_template:create': 'allow',
    'triage_template:update': 'allow',
    'triage_template:publish': 'allow',
    'organisation:read': 'allow',
    'organisation:create': 'allow',
    'organisation:update': 'allow',
    'feature_flag:read': 'allow',
    'feature_flag:update': 'allow',
    'audit_log:read': 'allow',
    'data_export:create': 'approval_required',
  },
};

export function decideAccess(role: Role, permission: string): AccessDecision {
  const row = (MATRIX as Partial<Record<string, Partial<Record<string, AccessDecision>>>>)[role];
  if (row === undefined) return 'deny';
  return row[permission] ?? 'deny';
}
