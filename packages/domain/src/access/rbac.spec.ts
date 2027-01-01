import type { Role } from '@doctoroncall/contracts';
import { describe, expect, it } from 'vitest';
import { ALL_PERMISSIONS, ALL_ROLES, decideAccess } from './rbac.js';

/**
 * FR-AUTH-05: deny-by-default RBAC. Decisions are 'allow' | 'masked' |
 * 'approval_required'; anything unlisted is denied. Organisation scoping and
 * masking/approval workflows are enforced by the API layer on top of this matrix
 * (PRD 11.3).
 */
describe('FR-AUTH-05 RBAC policy matrix', () => {
  it('patient can manage only their own-facing resources', () => {
    expect(decideAccess('patient', 'patient:read')).toBe('allow');
    expect(decideAccess('patient', 'patient:create')).toBe('allow');
    expect(decideAccess('patient', 'patient:update')).toBe('allow');
    expect(decideAccess('patient', 'consultation:create')).toBe('allow');
    expect(decideAccess('patient', 'prescription:read')).toBe('allow');
    expect(decideAccess('patient', 'prescription:issue')).toBe('deny');
    expect(decideAccess('patient', 'audit_log:read')).toBe('deny');
    expect(decideAccess('patient', 'data_export:create')).toBe('deny');
  });

  it('clinician can consult, prescribe and order labs, but not administer', () => {
    expect(decideAccess('clinician', 'consultation:update')).toBe('allow');
    expect(decideAccess('clinician', 'prescription:issue')).toBe('allow');
    expect(decideAccess('clinician', 'lab_order:create')).toBe('allow');
    expect(decideAccess('clinician', 'lab_order:verify')).toBe('deny');
    expect(decideAccess('clinician', 'triage_template:publish')).toBe('deny');
    expect(decideAccess('clinician', 'feature_flag:update')).toBe('deny');
    expect(decideAccess('clinician', 'data_export:create')).toBe('deny');
  });

  it('clinic_admin administers one organisation including flags and exports', () => {
    expect(decideAccess('clinic_admin', 'organisation:update')).toBe('allow');
    expect(decideAccess('clinic_admin', 'feature_flag:update')).toBe('allow');
    expect(decideAccess('clinic_admin', 'audit_log:read')).toBe('allow');
    expect(decideAccess('clinic_admin', 'data_export:create')).toBe('allow');
    expect(decideAccess('clinic_admin', 'prescription:issue')).toBe('deny');
  });

  it('program_admin has no direct patient access', () => {
    expect(decideAccess('program_admin', 'patient:read')).toBe('deny');
    expect(decideAccess('program_admin', 'consultation:read')).toBe('deny');
    expect(decideAccess('program_admin', 'organisation:update')).toBe('allow');
    expect(decideAccess('program_admin', 'data_export:create')).toBe('allow');
  });

  it('lab_partner processes and verifies results in order context only', () => {
    expect(decideAccess('lab_partner', 'lab_order:update')).toBe('allow');
    expect(decideAccess('lab_partner', 'lab_order:verify')).toBe('allow');
    expect(decideAccess('lab_partner', 'lab_order:create')).toBe('deny');
    expect(decideAccess('lab_partner', 'patient:read')).toBe('deny');
    expect(decideAccess('lab_partner', 'prescription:issue')).toBe('deny');
  });

  it('pharmacist verifies context and dispenses, but cannot prescribe', () => {
    expect(decideAccess('pharmacist', 'prescription:read')).toBe('allow');
    expect(decideAccess('pharmacist', 'prescription:dispense')).toBe('allow');
    expect(decideAccess('pharmacist', 'prescription:issue')).toBe('deny');
    expect(decideAccess('pharmacist', 'pharmacy_order:update')).toBe('allow');
  });

  it('finance sees money and masked-free operational reads, no clinical writes', () => {
    expect(decideAccess('finance', 'prescription:read')).toBe('allow');
    expect(decideAccess('finance', 'data_export:create')).toBe('allow');
    expect(decideAccess('finance', 'patient:read')).toBe('deny');
    expect(decideAccess('finance', 'consultation:update')).toBe('deny');
  });

  it('support gets masked clinical reads and approval-gated patient access', () => {
    expect(decideAccess('support', 'consultation:read')).toBe('masked');
    expect(decideAccess('support', 'prescription:read')).toBe('masked');
    expect(decideAccess('support', 'patient:read')).toBe('approval_required');
    expect(decideAccess('support', 'prescription:issue')).toBe('deny');
  });

  it('auditor reads clinically masked data and the audit trail', () => {
    expect(decideAccess('auditor', 'consultation:read')).toBe('masked');
    expect(decideAccess('auditor', 'lab_order:read')).toBe('masked');
    expect(decideAccess('auditor', 'audit_log:read')).toBe('allow');
    expect(decideAccess('auditor', 'patient:read')).toBe('deny');
    expect(decideAccess('auditor', 'data_export:create')).toBe('deny');
  });

  it('sysadmin operates the platform without direct PHI access', () => {
    expect(decideAccess('sysadmin', 'organisation:create')).toBe('allow');
    expect(decideAccess('sysadmin', 'triage_template:publish')).toBe('allow');
    expect(decideAccess('sysadmin', 'patient:read')).toBe('deny');
    expect(decideAccess('sysadmin', 'consultation:read')).toBe('deny');
    expect(decideAccess('sysadmin', 'data_export:create')).toBe('approval_required');
  });

  it('denies by default and decides every role x permission cell', () => {
    for (const role of ALL_ROLES) {
      for (const permission of ALL_PERMISSIONS) {
        expect(['allow', 'deny', 'masked', 'approval_required']).toContain(
          decideAccess(role, permission),
        );
      }
    }
    expect(decideAccess('clinician', 'nope:nope')).toBe('deny');
    expect(decideAccess('not-a-role' as Role, 'patient:read')).toBe('deny');
  });
});
