
import { LICENSE_EXIT_CODE, WitnessLicenseError } from './license.js';
import { COMMERCIAL_PLANS } from './commercial-config.js';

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

// Names used by the CLI's entitlement notice, in the order they are listed.
const FEATURE_LABELS = Object.freeze({
  'strict-release-gate': 'Enterprise Strict Release Gate',
  'evidence-dashboard': 'The Evidence Dashboard',
  'multi-persona-collision': 'Collision detection',
  'cross-origin-observation': 'Cross-origin observation',
  'behavioral-causality': 'Behavioral causality',
  'behavioral-archaeology': 'Behavioral archaeology',
  'counterfactual-basic': 'Counterfactual analysis',
  'impossible-state-basic': 'Reachable invalid-state analysis',
  'behavioral-causality-full': 'Full behavioral causality',
  'behavioral-archaeology-deep': 'Deep behavioral archaeology',
  'counterfactual-full': 'Full counterfactual analysis',
  'impossible-state-full': 'Full reachable invalid-state analysis',
  'full-scan': 'Full Scan',
  'auto-generation': 'Auto-generation'
});
const UPGRADE_HINT = ' Upgrade your shield at witness-engine.com to unlock full visibility.';

function listNames(names) {
  return names.length < 3 ? names.join(' and ') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
}

// The notice for LICENSE_FEATURE_NOT_ENTITLED: the missing features and the plans that include all of them,
// read from the commercial configuration. Without missingFeatures it repeats the error's own message.
export function entitlementNotice(error) {
  const missing = [...new Set(Array.isArray(error?.details?.missingFeatures) ? error.details.missingFeatures.map(String) : [])];
  if (!missing.length) return '[WITNESS NOTICE]: ' + String(error?.message || 'The selected plan does not include this feature.') + UPGRADE_HINT;
  const order = Object.keys(FEATURE_LABELS);
  const rank = (feature) => order.includes(feature) ? order.indexOf(feature) : order.length;
  const subject = [...missing].sort((a, b) => rank(a) - rank(b)).map((feature) => FEATURE_LABELS[feature] || feature).join('/');
  const including = Object.values(COMMERCIAL_PLANS).filter((plan) => missing.every((feature) => plan.features.includes(feature)));
  const plans = including.map((plan) => plan.displayName);
  if (!plans.length) return '[WITNESS NOTICE]: ' + subject + ' is not included in any current WITNESS plan.';
  const where = plans.length === 1 ? 'is exclusive to the ' + plans[0] + ' plan' : 'is included in the ' + listNames(plans) + ' plans';
  // No upgrade is offered when no plan that includes the feature is on sale.
  if (!including.some((plan) => plan.availability === 'available')) return '[WITNESS NOTICE]: ' + subject + ' ' + where + ', which is not on sale yet.';
  return '[WITNESS NOTICE]: ' + subject + ' ' + where + '.' + UPGRADE_HINT;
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
  const rendered = stream.isTTY ? `\u001b[33m${message}\u001b[0m` : message;
  stream.write(rendered + '\n');
  return true;
}
