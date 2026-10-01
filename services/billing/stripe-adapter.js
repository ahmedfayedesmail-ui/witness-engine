import crypto from 'node:crypto';
import { LicenseAuthorityError } from '../../src/license-authority.js';
import { normalizeRepositoryUrl } from '../../src/license.js';
import { COMMERCIAL_CURRENCY, COMMERCIAL_PLANS } from '../../src/commercial-config.js';
import {
  BILLING_EVENT_SCHEMA,
  createBillingEventEnvelope,
  createBillingEventSigningBytes
} from './contracts.js';
import { createBillingAdapter } from './adapter.js';

export const STRIPE_BILLING_ADAPTER_CONTRACT = 'witness-stripe-billing-adapter.v1';
export const STRIPE_PROVIDER = 'stripe';
export const STRIPE_DEFAULT_TOLERANCE_SECONDS = 300;

export const STRIPE_SUPPORTED_EVENT_TYPES = Object.freeze([
  'invoice.paid',
  'invoice.payment_failed',
  'customer.subscription.deleted'
]);

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

function assertPlainObject(value, name) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail('STRIPE_INPUT_INVALID', name + ' must be an object.');
  }
}

function assertString(value, name, max = 2048) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    fail('STRIPE_INPUT_INVALID', name + ' must be a non-empty string.');
  }
  return value;
}

function toRawBodyBuffer(rawBody) {
  if (Buffer.isBuffer(rawBody)) return rawBody;
  if (typeof rawBody === 'string') return Buffer.from(rawBody, 'utf8');
  if (rawBody instanceof Uint8Array) return Buffer.from(rawBody);
  fail('STRIPE_RAW_BODY_REQUIRED', 'Stripe webhook verification requires the unmodified raw request body.');
}

function parseStripeSignatureHeader(signatureHeader) {
  assertString(signatureHeader, 'Stripe-Signature', 8192);
  const timestampValues = [];
  const v1Signatures = [];

  for (const component of signatureHeader.split(',')) {
    const separator = component.indexOf('=');
    if (separator <= 0) continue;
    const key = component.slice(0, separator).trim();
    const value = component.slice(separator + 1).trim();
    if (key === 't') timestampValues.push(value);
    if (key === 'v1' && value) v1Signatures.push(value);
  }

  if (timestampValues.length !== 1 || v1Signatures.length < 1) {
    fail('STRIPE_SIGNATURE_HEADER_INVALID', 'Stripe-Signature must contain one timestamp and at least one v1 signature.');
  }

  const timestamp = Number(timestampValues[0]);
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    fail('STRIPE_SIGNATURE_TIMESTAMP_INVALID', 'Stripe webhook signature timestamp is invalid.');
  }

  return Object.freeze({timestamp, v1Signatures});
}

function constantTimeHexEqual(left, right) {
  if (!/^[a-f0-9]{64}$/.test(left) || !/^[a-f0-9]{64}$/.test(right)) return false;
  const leftBuffer = Buffer.from(left, 'hex');
  const rightBuffer = Buffer.from(right, 'hex');
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

export function verifyStripeWebhookSignature({
  rawBody,
  signatureHeader,
  webhookSecrets,
  toleranceSeconds = STRIPE_DEFAULT_TOLERANCE_SECONDS,
  now = () => Math.floor(Date.now() / 1000)
} = {}) {
  const body = toRawBodyBuffer(rawBody);

  if (!Array.isArray(webhookSecrets) || webhookSecrets.length < 1) {
    fail('STRIPE_WEBHOOK_SECRET_REQUIRED', 'At least one Stripe webhook signing secret is required.');
  }
  if (!Number.isSafeInteger(toleranceSeconds) || toleranceSeconds < 1 || toleranceSeconds > 86400) {
    fail('STRIPE_SIGNATURE_TOLERANCE_INVALID', 'Stripe signature tolerance must be an integer between 1 and 86400 seconds.');
  }
  if (typeof now !== 'function') {
    fail('STRIPE_CLOCK_INVALID', 'Stripe signature verification clock must be a function.');
  }

  const {timestamp, v1Signatures} = parseStripeSignatureHeader(signatureHeader);
  const current = Number(now());
  if (!Number.isSafeInteger(current)) {
    fail('STRIPE_CLOCK_INVALID', 'Stripe signature verification clock must return epoch seconds.');
  }

  if (Math.abs(current - timestamp) > toleranceSeconds) {
    fail('STRIPE_SIGNATURE_TIMESTAMP_OUT_OF_TOLERANCE', 'Stripe webhook signature timestamp is outside the configured tolerance.');
  }

  const signedPayload = Buffer.concat([
    Buffer.from(String(timestamp) + '.', 'utf8'),
    body
  ]);

  for (const secret of webhookSecrets) {
    if (typeof secret !== 'string' || !secret.trim()) continue;
    const expected = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
    for (const supplied of v1Signatures) {
      if (constantTimeHexEqual(expected, supplied)) return true;
    }
  }

  return false;
}

export function createStripeWebhookVerifier({
  webhookSecrets,
  toleranceSeconds = STRIPE_DEFAULT_TOLERANCE_SECONDS,
  now = () => Math.floor(Date.now() / 1000)
} = {}) {
  return Object.freeze(({rawBody, signatureHeader} = {}) =>
    verifyStripeWebhookSignature({
      rawBody,
      signatureHeader,
      webhookSecrets,
      toleranceSeconds,
      now
    })
  );
}

function readMetadata(object) {
  return object && typeof object === 'object' && object.metadata && typeof object.metadata === 'object'
    && !Array.isArray(object.metadata)
    ? object.metadata
    : {};
}

function firstNonEmpty(...values) {
  return values.find((value) => typeof value === 'string' && value.trim()) || null;
}

function resolveLicenseId(object) {
  const metadata = readMetadata(object);
  return firstNonEmpty(
    metadata.witness_license_id,
    metadata.witness_licenseId,
    metadata.license_id,
    metadata.licenseId
  );
}

function resolveRepository(object) {
  const metadata = readMetadata(object);
  return firstNonEmpty(
    metadata.witness_repository,
    metadata.witness_repo_url,
    metadata.repository,
    metadata.repoUrl
  );
}

function resolvePlan(object) {
  const metadata = readMetadata(object);
  return firstNonEmpty(metadata.witness_plan, metadata.plan);
}

function resolveCustomerId(object) {
  const metadata = readMetadata(object);
  return firstNonEmpty(
    metadata.witness_customer_id,
    metadata.customer_id,
    metadata.customerId,
    typeof object?.customer === 'string' ? object.customer : null
  );
}

function resolveCurrency(object) {
  const metadata = readMetadata(object);
  const candidate = firstNonEmpty(object?.currency, metadata.witness_currency, metadata.currency);
  return candidate ? candidate.toUpperCase() : COMMERCIAL_CURRENCY;
}

function resolveAmountMinor(eventType, object) {
  if (eventType === 'invoice.paid') {
    if (!Number.isSafeInteger(object?.amount_paid) || object.amount_paid < 0) {
      fail('STRIPE_AMOUNT_INVALID', 'invoice.paid requires a non-negative integer amount_paid.');
    }
    return object.amount_paid;
  }
  if (eventType === 'invoice.payment_failed') {
    if (!Number.isSafeInteger(object?.amount_due) || object.amount_due < 0) {
      fail('STRIPE_AMOUNT_INVALID', 'invoice.payment_failed requires a non-negative integer amount_due.');
    }
    return object.amount_due;
  }
  return 0;
}

function resolveSubscriptionId(object) {
  return firstNonEmpty(
    typeof object?.subscription === 'string' ? object.subscription : null,
    typeof object?.id === 'string' ? object.id : null
  );
}

function assertCommercialAlignment(record, stripeObject) {
  const planConfig = COMMERCIAL_PLANS[record.plan];
  if (!planConfig) {
    fail('STRIPE_PLAN_UNSUPPORTED', 'Authority license plan is not present in WITNESS commercial configuration.', {
      plan: record.plan
    });
  }

  const currency = resolveCurrency(stripeObject);
  if (currency !== COMMERCIAL_CURRENCY) {
    fail('STRIPE_CURRENCY_UNSUPPORTED', 'Stripe billing adapter accepts only the configured commercial currency.', {
      expectedCurrency: COMMERCIAL_CURRENCY,
      receivedCurrency: currency
    });
  }

  const stripePlan = resolvePlan(stripeObject);
  if (stripePlan && stripePlan !== record.plan) {
    fail('STRIPE_PLAN_MISMATCH', 'Stripe metadata plan does not match the Authority license plan.', {
      authorityPlan: record.plan,
      stripePlan
    });
  }

  const repository = resolveRepository(stripeObject);
  if (repository && normalizeRepositoryUrl(repository) !== record.repoUrl) {
    fail('STRIPE_REPOSITORY_MISMATCH', 'Stripe metadata repository does not match the Authority license repository.');
  }

  const customerId = resolveCustomerId(stripeObject);
  if (customerId && customerId !== record.customerId) {
    fail('STRIPE_CUSTOMER_MISMATCH', 'Stripe customer does not match the Authority license customer.');
  }

  const expectedUnitAmountMinor = Math.round(planConfig.priceUsd * 100);
  const lineItems = Array.isArray(stripeObject?.lines?.data) ? stripeObject.lines.data : [];
  const observedRecurringUnitAmounts = lineItems
    .map((line) => line?.price?.recurring ? line.price.unit_amount : null)
    .filter((value) => Number.isSafeInteger(value) && value >= 0);

  if (observedRecurringUnitAmounts.length > 0 && !observedRecurringUnitAmounts.includes(expectedUnitAmountMinor)) {
    fail('STRIPE_PRICE_MISMATCH', 'Stripe recurring unit amount does not match the configured WITNESS plan price.', {
      plan: record.plan,
      expectedUnitAmountMinor,
      observedRecurringUnitAmounts
    });
  }

  return Object.freeze({
    plan: record.plan,
    expectedUnitAmountMinor,
    currency
  });
}

function resolveInvoiceBillingType(record, invoice) {
  const billingReason = invoice?.billing_reason;
  if (billingReason === 'subscription_create') {
    if (record.state === 'pending' || record.state === 'grace') return 'payment.succeeded';
    fail('STRIPE_INITIAL_INVOICE_STATE_UNSUPPORTED', 'subscription_create invoice cannot activate a license from the current Authority state.', {
      licenseId: record.licenseId,
      state: record.state
    });
  }

  if (['subscription_cycle', 'subscription_threshold', 'subscription_update', 'subscription'].includes(billingReason)) {
    if (record.state === 'active') return 'subscription.renewed';
    fail('STRIPE_RENEWAL_INVOICE_STATE_UNSUPPORTED', 'Recurring Stripe invoice cannot renew a license that is not active.', {
      licenseId: record.licenseId,
      state: record.state,
      billingReason
    });
  }

  fail('STRIPE_BILLING_REASON_UNSUPPORTED', 'invoice.paid requires an explicit supported billing_reason.', {
    licenseId: record.licenseId,
    billingReason
  });
}

function resolveNormalizedType(stripeType, record, object) {
  if (stripeType === 'invoice.paid') return resolveInvoiceBillingType(record, object);
  if (stripeType === 'invoice.payment_failed') {
    if (record.state !== 'active') {
      fail('STRIPE_PAYMENT_FAILURE_STATE_UNSUPPORTED', 'invoice.payment_failed is only mapped from an active Authority license.', {
        licenseId: record.licenseId,
        state: record.state
      });
    }
    return 'payment.failed';
  }
  if (stripeType === 'customer.subscription.deleted') {
    if (!['pending', 'active'].includes(record.state)) {
      fail('STRIPE_CANCELLATION_STATE_UNSUPPORTED', 'customer.subscription.deleted cannot automatically transition the current Authority state.', {
        licenseId: record.licenseId,
        state: record.state
      });
    }
    return 'subscription.cancelled';
  }
  fail('STRIPE_EVENT_UNSUPPORTED', 'Unsupported Stripe event type: ' + stripeType);
}

async function normalizeStripeEvent(stripeEvent, {authority, clock}) {
  assertPlainObject(stripeEvent, 'Stripe event');

  const eventId = assertString(stripeEvent.id, 'Stripe event id', 256);
  const stripeType = assertString(stripeEvent.type, 'Stripe event type', 256);
  if (!STRIPE_SUPPORTED_EVENT_TYPES.includes(stripeType)) {
    fail('STRIPE_EVENT_UNSUPPORTED', 'Stripe event type is not enabled for this adapter: ' + stripeType);
  }
  const created = stripeEvent.created;
  if (!Number.isSafeInteger(created) || created <= 0) {
    fail('STRIPE_EVENT_TIMESTAMP_INVALID', 'Stripe event created timestamp is required.');
  }

  const object = stripeEvent.data?.object;
  assertPlainObject(object, 'Stripe event data.object');

  const licenseId = resolveLicenseId(object);
  if (!licenseId) {
    fail('STRIPE_LICENSE_METADATA_REQUIRED', 'Stripe event metadata must include witness_license_id.');
  }

  const record = await authority.getLicense(licenseId);
  if (!record) {
    fail('LICENSE_NOT_FOUND', 'Authority license referenced by Stripe event does not exist.', {licenseId});
  }

  assertCommercialAlignment(record, object);

  const customerId = resolveCustomerId(object);
  if (customerId && customerId !== record.customerId) {
    fail('STRIPE_CUSTOMER_MISMATCH', 'Stripe customer does not match the Authority license customer.', {
      licenseId,
      authorityCustomerId: record.customerId,
      stripeCustomerId: customerId
    });
  }

  const repository = resolveRepository(object) || record.repoUrl;
  const type = resolveNormalizedType(stripeType, record, object);
  const currency = resolveCurrency(object);
  const amountMinor = resolveAmountMinor(stripeType, object);
  const observedAt = new Date(created * 1000);
  if (Number.isNaN(observedAt.getTime())) {
    fail('STRIPE_EVENT_TIMESTAMP_INVALID', 'Stripe event created timestamp is invalid.');
  }

  const data = {
    licenseId,
    plan: record.plan,
    stripeEventId: eventId,
    stripeEventType: stripeType,
    stripeObjectId: object.id || null,
    stripeCustomerId: customerId || record.customerId,
    stripeSubscriptionId: resolveSubscriptionId(object),
    authorityStateBefore: record.state,
    expectedUnitAmountMinor: Math.round(COMMERCIAL_PLANS[record.plan].priceUsd * 100)
  };

  return Object.freeze({
    schema: BILLING_EVENT_SCHEMA,
    eventId,
    idempotencyKey: eventId,
    provider: STRIPE_PROVIDER,
    type,
    customerId: record.customerId,
    repository: normalizeRepositoryUrl(repository),
    currency,
    amountMinor,
    occurredAt: observedAt.toISOString(),
    data
  });
}

function parseStripeJson(rawBody) {
  const body = toRawBodyBuffer(rawBody);
  try {
    const parsed = JSON.parse(body.toString('utf8'));
    assertPlainObject(parsed, 'Stripe event');
    return parsed;
  } catch (error) {
    if (error instanceof LicenseAuthorityError) throw error;
    fail('STRIPE_PAYLOAD_INVALID', 'Stripe webhook payload is not valid JSON.');
  }
}

export function createStripeBillingAdapter({
  idempotencyStore,
  authority,
  webhookSecrets,
  toleranceSeconds = STRIPE_DEFAULT_TOLERANCE_SECONDS,
  clock = () => new Date(),
  leaseOrchestrator = null
} = {}) {
  if (!authority || typeof authority.getLicense !== 'function' || typeof authority.applyEvent !== 'function') {
    throw new LicenseAuthorityError('STRIPE_AUTHORITY_INVALID', 'Stripe adapter requires an Authority instance with getLicense() and applyEvent().');
  }
  if (!idempotencyStore || typeof idempotencyStore.transaction !== 'function') {
    throw new LicenseAuthorityError('STRIPE_IDEMPOTENCY_STORE_INVALID', 'Stripe adapter requires the billing idempotency store.');
  }
  if (typeof clock !== 'function') {
    throw new LicenseAuthorityError('STRIPE_CLOCK_INVALID', 'Stripe adapter clock must be a function.');
  }
  if (leaseOrchestrator !== null && (!leaseOrchestrator || typeof leaseOrchestrator.apply !== 'function')) {
    throw new LicenseAuthorityError('STRIPE_LEASE_ORCHESTRATOR_INVALID', 'Stripe lease orchestration must provide apply().');
  }

  const verifySignature = createStripeWebhookVerifier({
    webhookSecrets,
    toleranceSeconds,
    now: () => {
      const value = clock();
      const date = value instanceof Date ? value : new Date(value);
      if (Number.isNaN(date.getTime())) fail('STRIPE_CLOCK_INVALID', 'Stripe adapter clock must return a valid Date.');
      return Math.floor(date.getTime() / 1000);
    }
  });

  return Object.freeze({
    async handleWebhook({rawBody, signatureHeader} = {}) {
      const body = toRawBodyBuffer(rawBody);

      // Verify the raw Stripe payload before parsing or normalizing it.
      if (!verifySignature({rawBody: body, signatureHeader})) {
        fail('STRIPE_SIGNATURE_INVALID', 'Stripe webhook signature verification failed.');
      }

      const stripeEvent = parseStripeJson(body);
      const normalized = await normalizeStripeEvent(stripeEvent, {authority, clock});
      const envelope = createBillingEventEnvelope(normalized, {
        signature: signatureHeader,
        verification: {
          contract: STRIPE_BILLING_ADAPTER_CONTRACT,
          stripeEventId: stripeEvent.id,
          rawBodyVerified: true
        }
      });

      const billingAdapter = createBillingAdapter({
        idempotencyStore,
        authority,
        trustedProviders: [STRIPE_PROVIDER],
        applyAuthorityEvent: leaseOrchestrator
          ? (licenseId, authorityEvent, {metadata}) =>
            leaseOrchestrator.apply({
              licenseId,
              authorityEvent,
              operationKey: metadata.idempotencyKey,
              metadata
            })
          : null,
        // Stripe signs timestamp.rawBody, not WITNESS canonical event bytes.
        verifyProviderSignature: ({signature}) =>
          signature === signatureHeader && verifySignature({rawBody: body, signatureHeader})
      });

      return billingAdapter.accept(envelope);
    }
  });
}

export function createStripeTestSignature(rawBody, secret, timestamp) {
  const body = toRawBodyBuffer(rawBody);
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    fail('STRIPE_SIGNATURE_TIMESTAMP_INVALID', 'Test Stripe signature timestamp must be a positive integer.');
  }
  assertString(secret, 'secret', 4096);
  const signedPayload = Buffer.concat([
    Buffer.from(String(timestamp) + '.', 'utf8'),
    body
  ]);
  const digest = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
  return 't=' + timestamp + ',v1=' + digest;
}
