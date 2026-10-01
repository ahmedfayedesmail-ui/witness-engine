
import { LICENSE_EXIT_CODE, WitnessLicenseError } from './license.js';

export const LICENSE_SUPPORT_AUDIT_SCHEMA = 'witness-license-support-audit.v1';
export const WITNESS_SUPPORT_EMAIL = 'support@witness-engine.com';
export const LICENSE_EXPIRY_WARNING_DAYS = 7;
export const LICENSE_EXPIRY_WARNING_MS = LICENSE_EXPIRY_WARNING_DAYS * 24 * 60 * 60 * 1000;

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


export function getLicenseExpiryWarning(expiresAt, {now = new Date()} = {}) {
  const expiresMs = Date.parse(expiresAt);
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  if (!Number.isFinite(expiresMs) || !Number.isFinite(nowMs)) return null;
  const remainingMs = expiresMs - nowMs;
  if (remainingMs <= 0 || remainingMs > LICENSE_EXPIRY_WARNING_MS) return null;
  const remainingDays = Math.max(1, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
  const suffix = remainingDays === 1 ? '' : 's';
  return `[WITNESS WARNING]: License lease expires in ${remainingDays} day${suffix} (${new Date(expiresMs).toISOString()}). Renew before expiry to avoid a fail-closed CLI stop (exit code ${LICENSE_EXIT_CODE}).`;
}

export function printLicenseExpiryWarning(expiresAt, {now = new Date(), stream = process.stderr} = {}) {
  const message = getLicenseExpiryWarning(expiresAt, {now});
  if (!message || !stream?.write) return false;
  const rendered = stream.isTTY ? `\\u001b[33m${message}\\u001b[0m` : message;
  stream.write(rendered + '\\n');
  return true;
}
