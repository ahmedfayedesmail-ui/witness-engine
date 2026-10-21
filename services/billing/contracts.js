import crypto from 'node:crypto';
import { LicenseAuthorityError } from '../../src/license-authority.js';
import { classifyRefund, assertRefundPolicyDecision } from '../../src/refund-entitlement-policy.js';

export const BILLING_EVENT_SCHEMA = 'witness-billing-event.v1';
export const BILLING_IDEMPOTENCY_CONTRACT = 'witness-billing-idempotency.v1';
export const BILLING_EVENT_VERIFICATION_CONTRACT = 'witness-billing-event-verification.v1';

const ALLOWED_EVENT_TYPES = Object.freeze([
  'subscription.created',
  'subscription.renewed',
  'subscription.payment_failed',
  'subscription.cancelled',
  'payment.succeeded',
  'payment.failed',
  'refund.created'
]);

const ALLOWED_CURRENCIES = Object.freeze(['USD', 'EGP']);

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

function assertString(value, name, max = 512) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    fail('BILLING_INPUT_INVALID', name + ' must be a non-empty string.');
  }
  return value;
}

function assertIso(value, name) {
  assertString(value, name, 64);
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) fail('BILLING_TIMESTAMP_INVALID', name + ' must be ISO-8601.');
  return new Date(timestamp).toISOString();
}

function assertPlainObject(value, name) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail('BILLING_INPUT_INVALID', name + ' must be an object.');
  }
}

function assertMoney(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    fail('BILLING_AMOUNT_INVALID', 'Billing amount must be a non-negative integer minor-unit amount.');
  }
}

function canonicalizeValue(value) {
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, canonicalizeValue(value[key])])
    );
  }
  return value;
}

export function canonicalizeBillingEvent(event) {
  assertPlainObject(event, 'event');
  if (event.schema !== BILLING_EVENT_SCHEMA) fail('BILLING_SCHEMA_UNSUPPORTED', 'Unsupported billing event schema.');
  assertString(event.eventId, 'eventId', 256);
  assertString(event.idempotencyKey, 'idempotencyKey', 256);
  assertString(event.provider, 'provider', 64);
  if (!ALLOWED_EVENT_TYPES.includes(event.type)) fail('BILLING_EVENT_TYPE_UNSUPPORTED', 'Unsupported billing event type.');
  assertString(event.customerId, 'customerId', 256);
  assertString(event.repository, 'repository', 512);
  if (!ALLOWED_CURRENCIES.includes(event.currency)) fail('BILLING_CURRENCY_UNSUPPORTED', 'Unsupported billing currency.');
  assertMoney(event.amountMinor);
  const occurredAt = assertIso(event.occurredAt, 'occurredAt');
  assertPlainObject(event.data, 'data');

  const canonical = {
    schema: BILLING_EVENT_SCHEMA,
    eventId: event.eventId,
    idempotencyKey: event.idempotencyKey,
    provider: event.provider,
    type: event.type,
    customerId: event.customerId,
    repository: event.repository,
    currency: event.currency,
    amountMinor: event.amountMinor,
    occurredAt,
    data: canonicalizeValue(event.data)
  };
  return Object.freeze(canonical);
}

export function createBillingEventSigningBytes(event) {
  const canonical = canonicalizeBillingEvent(event);
  return Buffer.from(JSON.stringify(canonical));
}

export function hashBillingEvent(event) {
  return crypto.createHash('sha256').update(createBillingEventSigningBytes(event)).digest('hex');
}

export function createBillingEventEnvelope(event, { signature, verification = {} } = {}) {
  const canonical = canonicalizeBillingEvent(event);
  if (signature !== undefined) assertString(signature, 'signature', 4096);
  assertPlainObject(verification, 'verification');
  return Object.freeze({
    schema: BILLING_EVENT_SCHEMA,
    event: canonical,
    signature: signature || null,
    verification: Object.freeze({...verification}),
    eventHash: hashBillingEvent(canonical)
  });
}

export function assertBillingEventIdempotency(event, existing) {
  const canonical = canonicalizeBillingEvent(event);
  if (!existing) return { action: 'accept', event: canonical };

  if (existing.idempotencyKey !== canonical.idempotencyKey) {
    fail('BILLING_IDEMPOTENCY_KEY_MISMATCH', 'Existing idempotency record does not match the requested key.');
  }

  const incomingHash = hashBillingEvent(canonical);
  if (existing.eventHash !== incomingHash) {
    fail('BILLING_IDEMPOTENCY_CONFLICT', 'The same idempotency key was reused with different billing event content.', {
      idempotencyKey: canonical.idempotencyKey,
      existingEventHash: existing.eventHash,
      incomingEventHash: incomingHash
    });
  }

  return { action: existing.status === 'processed' ? 'duplicate' : 'resume', event: canonical };
}

export function assertVerifiedBillingEvent(envelope, {
  verifySignature,
  trustedProviders
} = {}) {
  assertPlainObject(envelope, 'envelope');
  if (envelope.schema !== BILLING_EVENT_SCHEMA) fail('BILLING_SCHEMA_UNSUPPORTED', 'Unsupported billing event schema.');
  const event = canonicalizeBillingEvent(envelope.event);
  if (envelope.eventHash !== hashBillingEvent(event)) {
    fail('BILLING_EVENT_HASH_INVALID', 'Billing event hash does not match canonical event content.');
  }
  if (typeof verifySignature !== 'function') {
    fail('BILLING_VERIFIER_REQUIRED', 'A provider-specific signature verifier is required.');
  }
  if (!Array.isArray(trustedProviders) || trustedProviders.length < 1 || !trustedProviders.includes(event.provider)) {
    fail('BILLING_PROVIDER_UNTRUSTED', 'Billing event provider is not trusted.');
  }
  if (typeof envelope.signature !== 'string' || !envelope.signature) {
    fail('BILLING_SIGNATURE_MISSING', 'Verified billing events must include a provider signature.');
  }

  const verification = verifySignature({
    provider: event.provider,
    signature: envelope.signature,
    signingBytes: createBillingEventSigningBytes(event),
    event
  });

  if (verification && typeof verification.then === 'function') {
    fail('BILLING_VERIFIER_ASYNC_UNSUPPORTED', 'The contract verifier must return a synchronous boolean at this boundary.');
  }
  if (verification !== true) {
    fail('BILLING_SIGNATURE_INVALID', 'Billing provider signature verification failed.');
  }

  return Object.freeze({
    verified: true,
    event,
    eventHash: envelope.eventHash
  });
}

export function assertBillingAuthorityMapping(event) {
  const canonical = canonicalizeBillingEvent(event);
  if (canonical.type === 'refund.created') {
    const decision = assertRefundPolicyDecision(classifyRefund({
      refundAmountMinor: canonical.data?.refundAmountMinor ?? canonical.amountMinor,
      originalAmountMinor: canonical.data?.originalAmountMinor,
      refundStatus: canonical.data?.refundStatus,
      final: canonical.data?.refundFinal === true
    }));
    return Object.freeze({
      authorityEvent: decision.authorityEvent,
      licenseId: canonical.data?.licenseId || null,
      refundDecision: decision
    });
  }

  const mapping = {
    'subscription.created': 'activate',
    'subscription.renewed': 'renew',
    'subscription.payment_failed': 'payment-failed',
    'subscription.cancelled': 'cancel',
    'payment.succeeded': 'payment-succeeded',
    'payment.failed': 'payment-failed'
  };
  const authorityEvent = mapping[canonical.type];
  if (!authorityEvent) fail('BILLING_AUTHORITY_EVENT_UNMAPPED', 'Billing event has no automatic Authority mapping.');
  return Object.freeze({
    authorityEvent,
    licenseId: canonical.data?.licenseId || null,
    refundDecision: null
  });
}
