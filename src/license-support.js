
import { LICENSE_EXIT_CODE, WitnessLicenseError } from './license.js';

export const LICENSE_SUPPORT_AUDIT_SCHEMA = 'witness-license-support-audit.v1';

const SUPPORT_STAGE_BY_CODE = Object.freeze({
  LICENSE_SIGNATURE_INVALID: 'signature',
  LICENSE_REPO_MISMATCH: 'repository-binding',
  LICENSE_KEY_ID_UNKNOWN: 'key-resolution',
  LICENSE_PUBLIC_KEY_UNAVAILABLE: 'key-resolution',
  LICENSE_PUBLIC_KEY_INVALID: 'key-resolution',
  LICENSE_STATUS_INVALID: 'lifecycle',
  LICENSE_NOT_YET_VALID: 'validity',
  LICENSE_EXPIRED: 'validity',
  LICENSE_FEATURE_NOT_ENTITLED: 'entitlement',
  LICENSE_PLAN_MISMATCH: 'entitlement'
});

const SUPPORT_SIGNAL_BY_CODE = Object.freeze({
  LICENSE_SIGNATURE_INVALID: 'signature-check-failed',
  LICENSE_REPO_MISMATCH: 'repository-binding-mismatch',
  LICENSE_KEY_ID_UNKNOWN: 'key-id-unavailable',
  LICENSE_PUBLIC_KEY_UNAVAILABLE: 'public-key-unavailable',
  LICENSE_PUBLIC_KEY_INVALID: 'public-key-invalid',
  LICENSE_STATUS_INVALID: 'license-status-invalid',
  LICENSE_NOT_YET_VALID: 'license-not-yet-valid',
  LICENSE_EXPIRED: 'license-expired',
  LICENSE_FEATURE_NOT_ENTITLED: 'missing-entitlement',
  LICENSE_PLAN_MISMATCH: 'plan-mismatch'
});

function supportSafeDetails(error) {
  if (error.code === 'LICENSE_REPO_MISMATCH') {
    return {
      licensedRepo: error.details?.licensedRepo,
      detectedRepo: error.details?.detectedRepo
    };
  }

  if (error.code === 'LICENSE_FEATURE_NOT_ENTITLED') {
    return {
      missingFeatures: Array.isArray(error.details?.missingFeatures)
        ? [...error.details.missingFeatures]
        : []
    };
  }

  return {};
}

export function createLicenseSupportAuditTuple(error) {
  if (!(error instanceof WitnessLicenseError)) return null;

  return {
    schema: LICENSE_SUPPORT_AUDIT_SCHEMA,
    exitCode: LICENSE_EXIT_CODE,
    code: error.code,
    stage: SUPPORT_STAGE_BY_CODE[error.code] || 'verification',
    signal: SUPPORT_SIGNAL_BY_CODE[error.code] || 'license-verification-failed',
    details: supportSafeDetails(error)
  };
}
