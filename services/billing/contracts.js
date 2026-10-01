import crypto from 'node:crypto';

import { normalizeRepositoryUrl } from '../../src/license.js';

export const BILLING_EVENT_SCHEMA = 'witness-billing-event.v1';
export const BILLING_EVENT_TYPES = Object.freeze([
  'subscription.started',
  'subscription.renewed',
  'invoice.paid',
  'invoice.payment_failed',
  'subscription.cancelled'
]);
export const BILLING_STATUSES = Object.freeze([
  'active',
  'succeeded',
  'failed',
  'cancelled'
]);
export const BILLING_CURRENCIES = Object.freeze(['USD', 'EGP']);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertString(value, name, max = 256) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new Error('BILLING_CONTRACT_INVALID: ' + name + ' must be a non-empty bounded string.');
  }
}

function assertIso(value, name) {
  assertString(value, name, 64);
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw new Error('BILLING_CONTRACT_INVALID: ' + name + ' must be a valid ISO-8601 timestamp.');
  }
  return new Date(parsed).toISOString();
}

function canonicalize(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
  return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonicalize(value[key])).join(',') + '}';
}

function assertPositiveMinorUnits(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error('BILLING_CONTRACT_INVALID: ' + name + ' must be a non-negative safe integer.');
  }
}

export function validateBillingEvent(event) {
  if (!isPlainObject(event)) {
    throw new Error('BILLING_CONTRACT_INVALID: billing event must be an object.');
  }
  if (event.schema !== BILLING_EVENT_SCHEMA) {
    throw new Error('BILLING_CONTRACT_SCHEMA_UNSUPPORTED: unsupported billing event schema.');
  }

  for (const field of ['eventId', 'provider', 'eventType', 'occurredAt', 'receivedAt', 'customerId', 'repoUrl', 'plan', 'currency', 'amountMinor', 'status']) {
    if (!(field in event)) {
      throw new Error('BILLING_CONTRACT_INVALID: missing "' + field + '".');
    }
  }

  assertString(event.eventId, 'eventId', 256);
  assertString(event.provider, 'provider', 64);
  assertString(event.eventType, 'eventType', 128);
  if (!BILLING_EVENT_TYPES.includes(event.eventType)) {
    throw new Error('BILLING_CONTRACT_EVENT_TYPE_UNSUPPORTED: unsupported billing event type.');
  }

  const occurredAt = assertIso(event.occurredAt, 'occurredAt');
  const receivedAt = assertIso(event.receivedAt, 'receivedAt');
  assertString(event.customerId, 'customerId', 256);
  const repoUrl = normalizeRepositoryUrl(event.repoUrl);
  assertString(event.plan, 'plan', 128);

  if (!BILLING_CURRENCIES.includes(event.currency)) {
    throw new Error('BILLING_CONTRACT_CURRENCY_UNSUPPORTED: unsupported billing currency.');
  }

  assertPositiveMinorUnits(event.amountMinor, 'amountMinor');

  if (!BILLING_STATUSES.includes(event.status)) {
    throw new Error('BILLING_CONTRACT_STATUS_UNSUPPORTED: unsupported billing status.');
  }

  if (event.billingInterval !== undefined) {
    if (event.billingInterval !== null && !['monthly'].includes(event.billingInterval)) {
      throw new Error('BILLING_CONTRACT_INTERVAL_UNSUPPORTED: unsupported billing interval.');
    }
  }

  if (event.subscriptionId !== undefined && event.subscriptionId !== null) {
    assertString(event.subscriptionId, 'subscriptionId', 256);
  }
  if (event.invoiceId !== undefined && event.invoiceId !== null) {
    assertString(event.invoiceId, 'invoiceId', 256);
  }

  if (event.providerEventId !== undefined && event.providerEventId !== null) {
    assertString(event.providerEventId, 'providerEventId', 256);
  }

  if ('metadata' in event && !isPlainObject(event.metadata)) {
    throw new Error('BILLING_CONTRACT_METADATA_INVALID: metadata must be an object.');
  }

  if ('verification' in event) {
    if (!isPlainObject(event.verification) || event.verification.verified !== true) {
      throw new Error('BILLING_CONTRACT_VERIFICATION_REQUIRED: billing event must carry successful verification evidence.');
    }
    assertString(event.verification.method, 'verification.method', 128);
  }

  return Object.freeze({
    ...event,
    occurredAt,
    receivedAt,
    repoUrl
  });
}

export function createBillingEventFingerprint(event) {
  const checked = validateBillingEvent(event);
  return crypto
    .createHash('sha256')
    .update(canonicalize(checked), 'utf8')
    .digest('hex');
}

export function createBillingEvent({
  provider,
  providerEventId,
  eventId = providerEventId,
  eventType,
  occurredAt,
  receivedAt = new Date().toISOString(),
  customerId,
  repoUrl,
  plan,
  billingInterval = 'monthly',
  currency,
  amountMinor,
  status,
  subscriptionId = null,
  invoiceId = null,
  metadata = {},
  verification
} = {}) {
  return validateBillingEvent({
    schema: BILLING_EVENT_SCHEMA,
    eventId,
    provider,
    providerEventId,
    eventType,
    occurredAt,
    receivedAt,
    customerId,
    repoUrl,
    plan,
    billingInterval,
    currency,
    amountMinor,
    status,
    subscriptionId,
    invoiceId,
    metadata,
    verification
  });
}
