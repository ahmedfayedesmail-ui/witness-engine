import { normalizeRepositoryUrl, createLicenseSigningBytes } from './license.js';

export const LICENSE_AUTHORITY_SCHEMA = 'witness-license-authority.v1';
export const LICENSE_LEASE_SCHEMA = 'witness-license-lease.v1';

export const LICENSE_AUTHORITY_STATES = Object.freeze([
  'pending',
  'active',
  'grace',
  'cancelled',
  'expired',
  'revoked',
  'suspended'
]);

export const LICENSE_AUTHORITY_EVENTS = Object.freeze([
  'activate',
  'renew',
  'payment-failed',
  'payment-succeeded',
  'cancel',
  'grace-ended',
  'suspend',
  'resume',
  'revoke',
  'expire'
]);

const TRANSITIONS = Object.freeze({
  pending: Object.freeze({
    activate: 'active',
    'payment-succeeded': 'active',
    cancel: 'cancelled',
    expire: 'expired',
    revoke: 'revoked'
  }),
  active: Object.freeze({
    renew: 'active',
    'payment-failed': 'grace',
    cancel: 'cancelled',
    suspend: 'suspended',
    revoke: 'revoked',
    expire: 'expired'
  }),
  grace: Object.freeze({
    'payment-succeeded': 'active',
    'grace-ended': 'expired',
    suspend: 'suspended',
    revoke: 'revoked',
    expire: 'expired'
  }),
  cancelled: Object.freeze({
    expire: 'expired',
    revoke: 'revoked'
  }),
  suspended: Object.freeze({
    resume: 'active',
    expire: 'expired',
    revoke: 'revoked'
  }),
  expired: Object.freeze({}),
  revoked: Object.freeze({})
});

export class LicenseAuthorityError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'LicenseAuthorityError';
    this.code = code;
    this.details = details;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertIsoTimestamp(value, name) {
  if (typeof value !== 'string' || !value.trim() || !Number.isFinite(Date.parse(value))) {
    throw new LicenseAuthorityError(
      'LEASE_TIMESTAMP_INVALID',
      'Lease ' + name + ' must be a valid ISO-8601 timestamp.'
    );
  }
  return new Date(Date.parse(value)).toISOString();
}

function assertString(value, name, max = 256) {
  if (typeof value !== 'string' || value.length < 1 || value.length > max) {
    throw new LicenseAuthorityError(
      'LEASE_FIELD_INVALID',
      'Lease ' + name + ' must be a non-empty string of at most ' + max + ' characters.'
    );
  }
}

function assertFeatures(features) {
  if (!Array.isArray(features) || features.length < 1 || features.length > 200) {
    throw new LicenseAuthorityError('LEASE_FEATURES_INVALID', 'Lease features must be a non-empty array.');
  }
  if (features.some((feature) => typeof feature !== 'string' || !feature || feature.length > 128)) {
    throw new LicenseAuthorityError('LEASE_FEATURES_INVALID', 'Lease features must contain only non-empty strings.');
  }
  if (new Set(features).size !== features.length) {
    throw new LicenseAuthorityError('LEASE_FEATURES_INVALID', 'Lease features must not contain duplicates.');
  }
  return [...features];
}

export function transitionLicenseState(currentState, event, { now = new Date(), metadata = {} } = {}) {
  if (!LICENSE_AUTHORITY_STATES.includes(currentState)) {
    throw new LicenseAuthorityError('LICENSE_STATE_INVALID', 'Unsupported license authority state "' + String(currentState) + '".');
  }
  if (!LICENSE_AUTHORITY_EVENTS.includes(event)) {
    throw new LicenseAuthorityError('LICENSE_EVENT_INVALID', 'Unsupported license authority event "' + String(event) + '".');
  }
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new LicenseAuthorityError('LICENSE_CLOCK_INVALID', 'Transition clock must be a valid Date.');
  }
  if (!isPlainObject(metadata)) {
    throw new LicenseAuthorityError('LICENSE_METADATA_INVALID', 'Transition metadata must be an object.');
  }

  const nextState = TRANSITIONS[currentState]?.[event];
  if (!nextState) {
    throw new LicenseAuthorityError(
      'LICENSE_STATE_TRANSITION_INVALID',
      'Event "' + event + '" is not allowed from state "' + currentState + '".',
      { currentState, event }
    );
  }

  return Object.freeze({
    previousState: currentState,
    state: nextState,
    event,
    changedAt: now.toISOString(),
    metadata: { ...metadata }
  });
}

export function canTransitionLicenseState(currentState, event) {
  if (!LICENSE_AUTHORITY_STATES.includes(currentState) || !LICENSE_AUTHORITY_EVENTS.includes(event)) {
    return false;
  }
  return Boolean(TRANSITIONS[currentState]?.[event]);
}

export function isTerminalLicenseState(state) {
  return state === 'expired' || state === 'revoked';
}

export function validateLicenseLeaseEnvelope(envelope) {
  if (!isPlainObject(envelope)) {
    throw new LicenseAuthorityError('LEASE_ENVELOPE_INVALID', 'License lease envelope must be an object.');
  }
  if (envelope.schema !== LICENSE_LEASE_SCHEMA) {
    throw new LicenseAuthorityError('LEASE_SCHEMA_UNSUPPORTED', 'Unsupported lease schema: ' + String(envelope.schema));
  }
  assertString(envelope.kid, 'kid', 128);
  if (typeof envelope.signature !== 'string' || !/^[A-Za-z0-9_-]+$/.test(envelope.signature)) {
    throw new LicenseAuthorityError('LEASE_SIGNATURE_INVALID', 'License lease signature must be base64url text.');
  }

  const payload = envelope.payload;
  if (!isPlainObject(payload)) {
    throw new LicenseAuthorityError('LEASE_PAYLOAD_INVALID', 'License lease payload must be an object.');
  }

  for (const field of ['leaseId', 'licenseId', 'customerId', 'plan', 'repoUrl', 'issuedAt', 'notBefore', 'expiresAt', 'status']) {
    if (!(field in payload)) {
      throw new LicenseAuthorityError('LEASE_PAYLOAD_INVALID', 'License lease payload is missing "' + field + '".');
    }
  }

  assertString(payload.leaseId, 'leaseId');
  assertString(payload.licenseId, 'licenseId');
  assertString(payload.customerId, 'customerId');
  assertString(payload.plan, 'plan', 128);
  const repoUrl = normalizeRepositoryUrl(payload.repoUrl);
  const issuedAt = assertIsoTimestamp(payload.issuedAt, 'issuedAt');
  const notBefore = assertIsoTimestamp(payload.notBefore, 'notBefore');
  const expiresAt = assertIsoTimestamp(payload.expiresAt, 'expiresAt');

  if (Date.parse(issuedAt) > Date.parse(expiresAt)) {
    throw new LicenseAuthorityError('LEASE_WINDOW_INVALID', 'Lease issuedAt must not be after expiresAt.');
  }
  if (Date.parse(notBefore) > Date.parse(expiresAt)) {
    throw new LicenseAuthorityError('LEASE_WINDOW_INVALID', 'Lease notBefore must not be after expiresAt.');
  }

  if (payload.status !== 'active') {
    throw new LicenseAuthorityError('LEASE_STATUS_INVALID', 'Only active leases can authorize WITNESS execution.');
  }

  const features = assertFeatures(payload.features);
  const generation = payload.generation === undefined ? 1 : payload.generation;
  if (!Number.isSafeInteger(generation) || generation < 1) {
    throw new LicenseAuthorityError('LEASE_GENERATION_INVALID', 'Lease generation must be a positive safe integer.');
  }

  return {
    schema: LICENSE_LEASE_SCHEMA,
    kid: envelope.kid,
    payload: {
      ...payload,
      repoUrl,
      issuedAt,
      notBefore,
      expiresAt,
      features,
      generation
    },
    signature: envelope.signature
  };
}

export function createLicenseLeaseSigningBytes(envelope) {
  if (envelope?.schema !== LICENSE_LEASE_SCHEMA) {
    throw new LicenseAuthorityError('LEASE_SCHEMA_UNSUPPORTED', 'License lease signing requires schema "' + LICENSE_LEASE_SCHEMA + '".');
  }
  return createLicenseSigningBytes(envelope);
}
