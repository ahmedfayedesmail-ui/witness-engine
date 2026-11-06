import crypto from 'node:crypto';
import { LicenseAuthorityError } from '@/lib/witness/license-authority.js';
import { COMMERCIAL_CURRENCY, COMMERCIAL_PLANS, COMMERCIAL_ADDONS, ownEntry } from '@/lib/witness/commercial-config.js';
import { normalizeRepositoryUrl } from '@/lib/witness/license.js';
import { recordBillingEvent } from './idempotency-store.js';
import { BILLING_EVENT_SCHEMA, hashBillingEvent } from './contracts.js';

export const LEMON_SQUEEZY_BILLING_ADAPTER_CONTRACT = 'witness-lemonsqueezy-billing-adapter.v1';
export const LEMON_SQUEEZY_PROVIDER = 'lemon-squeezy';
export const LEMON_SQUEEZY_SIGNATURE_HEADER = 'X-Signature';
export const LEMON_SQUEEZY_EVENT_HEADER = 'X-Event-Name';

export const LEMON_SQUEEZY_SUPPORTED_EVENTS = Object.freeze([
  'subscription_created',
  'subscription_payment_success',
  'subscription_cancelled',
  'subscription_payment_refunded',
  'order_refunded'
]);

// A refund is recorded on the activation and stops automatic renewal. It does not withdraw the licence already
// delivered: an offline licence stays valid until its expiresAt (owner decision O2, docs/live-billing-activation.md).
export const LEMON_SQUEEZY_REFUND_EVENTS = Object.freeze(['subscription_payment_refunded', 'order_refunded']);
const LEMON_REFUND_STATUSES = Object.freeze(['refunded', 'partial_refund']);

const INVOICE_EVENTS = Object.freeze(['subscription_payment_success', 'subscription_payment_refunded']);

function resourceTypeFor(eventName) {
  if (INVOICE_EVENTS.includes(eventName)) return 'subscription-invoices';
  if (eventName === 'order_refunded') return 'orders';
  return 'subscriptions';
}

// Lemon can refund the same invoice or order more than once (partial refunds); each refund has its own key, and a
// retried delivery of the same refund has the same key.
function lemonIdempotencyKey(eventName, id, attributes) {
  const key = 'lemon:' + eventName + ':' + id;
  return LEMON_SQUEEZY_REFUND_EVENTS.includes(eventName) ? key + ':refunded:' + String(attributes?.refunded_amount) : key;
}

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

function assertPlainObject(value, name) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail('LEMON_INPUT_INVALID', name + ' must be an object.');
  }
}

function assertString(value, name, max = 4096) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    fail('LEMON_INPUT_INVALID', name + ' must be a non-empty bounded string.');
  }
  return value.trim();
}

function rawBuffer(rawBody) {
  if (Buffer.isBuffer(rawBody)) return rawBody;
  if (typeof rawBody === 'string') return Buffer.from(rawBody, 'utf8');
  if (rawBody instanceof Uint8Array) return Buffer.from(rawBody);
  fail('LEMON_RAW_BODY_REQUIRED', 'Lemon Squeezy webhook verification requires the unmodified raw request body.');
}

function assertHexDigest(value) {
  const digest = assertString(value, LEMON_SQUEEZY_SIGNATURE_HEADER, 256);
  if (!/^[a-f0-9]{64}$/i.test(digest)) {
    fail('LEMON_SIGNATURE_INVALID', 'Lemon Squeezy X-Signature must be a 64-character hexadecimal HMAC-SHA256 digest.');
  }
  return digest.toLowerCase();
}

export function calculateLemonSqueezySignature(rawBody, signingSecret) {
  const body = rawBuffer(rawBody);
  const secret = assertString(signingSecret, 'LEMON_SQUEEZY_WEBHOOK_SECRET', 4096);
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

export function verifyLemonSqueezySignature({rawBody, signature, signingSecrets} = {}) {
  const body = rawBuffer(rawBody);
  if (!Array.isArray(signingSecrets) || signingSecrets.length < 1) {
    fail('LEMON_WEBHOOK_SECRET_REQUIRED', 'At least one Lemon Squeezy webhook signing secret is required.');
  }
  const received = Buffer.from(assertHexDigest(signature), 'hex');
  for (const secret of signingSecrets) {
    if (typeof secret !== 'string' || !secret.trim()) continue;
    const expected = Buffer.from(calculateLemonSqueezySignature(body, secret), 'hex');
    if (expected.length === received.length && crypto.timingSafeEqual(expected, received)) return true;
  }
  return false;
}

function parseJsonAfterSignature(rawBody) {
  const body = rawBuffer(rawBody);
  try {
    const parsed = JSON.parse(body.toString('utf8'));
    assertPlainObject(parsed, 'Lemon Squeezy webhook payload');
    return parsed;
  } catch (error) {
    if (error instanceof LicenseAuthorityError) throw error;
    fail('LEMON_PAYLOAD_INVALID', 'Lemon Squeezy webhook payload is not valid JSON.');
  }
}

function eventNameFrom(payload, eventHeader) {
  const header = assertString(eventHeader, LEMON_SQUEEZY_EVENT_HEADER, 256);
  const metaName = assertString(payload.meta?.event_name, 'meta.event_name', 256);
  if (header !== metaName) {
    fail('LEMON_EVENT_NAME_MISMATCH', 'X-Event-Name must exactly match meta.event_name.', {
      header,
      metaEventName: metaName
    });
  }
  if (!LEMON_SQUEEZY_SUPPORTED_EVENTS.includes(header)) {
    fail('LEMON_EVENT_UNSUPPORTED', 'Unsupported Lemon Squeezy event type: ' + header);
  }
  return header;
}

function eventData(payload, eventName) {
  assertPlainObject(payload.data, 'Lemon Squeezy data');
  const type = assertString(payload.data.type, 'data.type', 128);
  const id = assertString(payload.data.id, 'data.id', 256);
  const attributes = payload.data.attributes;
  assertPlainObject(attributes, 'data.attributes');

  const expectedType = resourceTypeFor(eventName);
  if (type !== expectedType) {
    fail('LEMON_RESOURCE_TYPE_MISMATCH', 'Lemon Squeezy data.type does not match the webhook event contract.', {
      eventName,
      expectedType,
      receivedType: type
    });
  }
  return Object.freeze({type, id, attributes});
}

function customData(payload) {
  const value = payload.meta?.custom_data;
  if (value === undefined || value === null) return {};
  assertPlainObject(value, 'meta.custom_data');
  return value;
}

function requiredCustomString(payload, key) {
  const value = customData(payload)[key];
  if (typeof value !== 'string' || !value.trim() || value.length > 512) {
    fail('LEMON_WITNESS_METADATA_REQUIRED', 'Lemon Squeezy meta.custom_data.' + key + ' is required.');
  }
  return value.trim();
}

function resolveLicenseId(payload) {
  return requiredCustomString(payload, 'witness_license_id');
}

function resolveAddOnIds(payload) {
  const raw = customData(payload).witness_addon_ids;
  if (raw === undefined || raw === null || raw === '') return [];
  let ids = raw;
  if (typeof raw === 'string') {
    try {
      ids = JSON.parse(raw);
    } catch {
      ids = raw.split(',').map((value) => value.trim()).filter(Boolean);
    }
  }
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !ownEntry(COMMERCIAL_ADDONS, id.trim()))) {
    fail('LEMON_ADDON_METADATA_INVALID', 'witness_addon_ids must contain only supported WITNESS add-on ids.');
  }
  return [...new Set(ids.map((id) => id.trim()))].sort();
}

function resolvePlan(payload) {
  return requiredCustomString(payload, 'witness_plan');
}

function resolveRepository(payload) {
  return requiredCustomString(payload, 'witness_repository');
}

function resolveCustomerId(payload, attributes) {
  const custom = customData(payload);
  const customCustomer = custom.witness_customer_id;
  const providerCustomer = attributes.customer_id;
  if (customCustomer !== undefined && (!Number.isSafeInteger(Number(customCustomer)) && typeof customCustomer !== 'string')) {
    fail('LEMON_CUSTOMER_ID_INVALID', 'witness_customer_id must be a string or integer.');
  }
  if (customCustomer !== undefined && providerCustomer !== undefined && String(customCustomer) !== String(providerCustomer)) {
    fail('LEMON_CUSTOMER_MISMATCH', 'Lemon Squeezy customer metadata does not match the provider customer id.');
  }
  return String(providerCustomer ?? customCustomer ?? '').trim();
}

const WITNESS_CHECKOUT_KEYS = Object.freeze([
  'witness_activation_id',
  'witness_license_id',
  'witness_customer_id',
  'witness_repository',
  'witness_plan',
  'witness_addon_ids'
]);

function providerIdText(value, name) {
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof text !== 'string' || !text.trim() || text.length > 128) {
    fail('LEMON_PROVIDER_ID_INVALID', 'Lemon Squeezy ' + name + ' must be a bounded id.');
  }
  return text.trim();
}

// Lemon assigns its customer and subscription ids at checkout, after the activation exists; fulfillment binds them
// to the activation on the first event and checks them on every later one. An order carries no subscription id.
function lemonProviderAccount(eventName, resourceId, attributes) {
  const invoice = INVOICE_EVENTS.includes(eventName);
  return Object.freeze({
    provider: LEMON_SQUEEZY_PROVIDER,
    customerId: providerIdText(attributes.customer_id, 'customer_id'),
    subscriptionId: eventName === 'order_refunded'
      ? null
      : providerIdText(invoice ? attributes.subscription_id : resourceId, invoice ? 'subscription_id' : 'subscription id')
  });
}

// Checkout data names the activation when the event carries it. An event without it resolves through the subscription
// an earlier event bound; until one has, the event is refused, so Lemon retries it after the event that binds.
async function resolveFulfillmentActivation(payload, providerAccount, fulfillmentService) {
  const custom = customData(payload);
  if (WITNESS_CHECKOUT_KEYS.some((key) => custom[key] !== undefined) || !providerAccount.subscriptionId) {
    const activationId = requiredCustomString(payload, 'witness_activation_id');
    const licenseId = resolveLicenseId(payload);
    if ('lic_' + activationId !== licenseId) {
      fail('LEMON_ACTIVATION_LICENSE_MISMATCH', 'Webhook activation id does not match the Authority license id.');
    }
    return Object.freeze({activationId, licenseId});
  }
  const bound = await fulfillmentService.findActivationByProviderSubscription({
    provider: providerAccount.provider,
    subscriptionId: providerAccount.subscriptionId
  });
  if (!bound) {
    fail('LEMON_ACTIVATION_UNRESOLVED', 'The event carries no WITNESS checkout data and its subscription is not bound to an activation yet.');
  }
  return Object.freeze({activationId: bound.activationId, licenseId: bound.licenseId});
}

function parseIso(value, name) {
  const text = assertString(value, name, 128);
  const time = Date.parse(text);
  if (!Number.isFinite(time)) fail('LEMON_TIMESTAMP_INVALID', name + ' must be ISO-8601.');
  return new Date(time);
}

function expectedVariantForPlan(plan, env, addOnIds = []) {
  const ids = Array.isArray(addOnIds) ? addOnIds : [];
  if (ids.includes('protection-engine')) {
    if (plan !== 'enterprise-shield' || ids.length !== 1) {
      fail('LEMON_ADDON_PLAN_INVALID', 'Protection Engine is only valid with Enterprise Shield and must be the only add-on in this checkout.');
    }
    const value = env.WITNESS_LEMONSQUEEZY_ENTERPRISE_PROTECTION_VARIANT_ID;
    if (typeof value !== 'string' || !/^\d+$/.test(value)) {
      fail('LEMON_ADDON_VARIANT_CONFIGURATION_REQUIRED', 'A valid Lemon Squeezy Enterprise + Protection Engine variant id is required.');
    }
    return Number(value);
  }

  const mapping = {
    pro: env.WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID,
    'enterprise-shield': env.WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID
  };
  const value = mapping[plan];
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    fail('LEMON_VARIANT_CONFIGURATION_REQUIRED', 'A valid Lemon Squeezy variant id is required for the Authority plan.', {plan});
  }
  return Number(value);
}

// A rehearsal (testMode) accepts only test-mode objects; live billing only live ones.
function assertTestMode(attributes, testMode = false) {
  if (testMode) {
    if (attributes.test_mode !== true) {
      fail('LEMON_TEST_MODE_REQUIRED', 'A test-mode rehearsal accepts only test_mode=true webhook objects.');
    }
    return;
  }
  if (attributes.test_mode !== false) {
    fail('LEMON_TEST_MODE_UNSAFE', 'Live Lemon Squeezy billing accepts only test_mode=false webhook objects.');
  }
}

function assertProviderSubscription(result, {
  subscriptionId,
  customerId,
  expectedStoreId,
  expectedVariantId,
  clock,
  testMode = false
}) {
  assertPlainObject(result, 'Lemon Squeezy subscription response');
  const data = result.data;
  assertPlainObject(data, 'Lemon Squeezy subscription data');
  if (data.type !== 'subscriptions' || String(data.id) !== String(subscriptionId)) {
    fail('LEMON_SUBSCRIPTION_RESOURCE_MISMATCH', 'Subscription lookup returned an unexpected resource.', {
      expectedSubscriptionId: String(subscriptionId),
      receivedType: data.type,
      receivedId: data.id
    });
  }

  const attributes = data.attributes;
  assertPlainObject(attributes, 'Lemon Squeezy subscription attributes');

  if (testMode) {
    if (attributes.test_mode !== true) {
      fail('LEMON_SUBSCRIPTION_TEST_MODE_REQUIRED', 'A test-mode rehearsal subscription lookup returned a live object.');
    }
  } else if (attributes.test_mode !== false) {
    fail('LEMON_SUBSCRIPTION_TEST_MODE_UNSAFE', 'Subscription lookup returned a test-mode object.');
  }

  if (!Number.isSafeInteger(Number(attributes.store_id)) || Number(attributes.store_id) !== Number(expectedStoreId)) {
    fail('LEMON_SUBSCRIPTION_STORE_MISMATCH', 'Subscription store id does not match the configured live store.');
  }

  if (!Number.isSafeInteger(Number(attributes.customer_id)) || String(attributes.customer_id) !== String(customerId)) {
    fail('LEMON_SUBSCRIPTION_CUSTOMER_MISMATCH', 'Subscription customer id does not match the Lemon Squeezy customer of the event.');
  }

  if (!Number.isSafeInteger(Number(attributes.variant_id)) || Number(attributes.variant_id) !== Number(expectedVariantId)) {
    fail('LEMON_SUBSCRIPTION_VARIANT_MISMATCH', 'Subscription variant id does not match the configured WITNESS plan variant.');
  }

  if (String(attributes.status || '').toLowerCase() !== 'active') {
    fail('LEMON_SUBSCRIPTION_NOT_ACTIVE', 'A paid WITNESS entitlement requires an active Lemon Squeezy subscription.', {
      status: attributes.status
    });
  }

  const renewsAt = parseIso(attributes.renews_at, 'subscription.renews_at');
  const now = typeof clock === 'function' ? clock() : new Date();
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    fail('LEMON_CLOCK_INVALID', 'Lemon Squeezy subscription resolver clock must return a valid Date.');
  }
  if (renewsAt.getTime() <= now.getTime()) {
    fail('LEMON_SUBSCRIPTION_RENEWAL_WINDOW_INVALID', 'Subscription renews_at must be in the future for a successful payment.');
  }

  return Object.freeze({
    subscriptionId: String(subscriptionId),
    customerId: String(attributes.customer_id),
    storeId: Number(attributes.store_id),
    variantId: Number(attributes.variant_id),
    status: String(attributes.status),
    entitlementExpiresAt: renewsAt.toISOString()
  });
}

export function createLemonSqueezySubscriptionResolver({
  apiKey,
  baseUrl = 'https://api.lemonsqueezy.com/v1',
  fetchImpl = globalThis.fetch,
  clock = () => new Date(),
  timeoutMs = 8000,
  testMode = false
} = {}) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) {
    fail('LEMON_API_KEY_REQUIRED', 'A live Lemon Squeezy API key is required for authoritative subscription enrichment.');
  }
  if (typeof testMode !== 'boolean') {
    fail('LEMON_TEST_MODE_INVALID', 'Subscription lookup testMode must be true or false.');
  }
  if (typeof fetchImpl !== 'function') {
    fail('LEMON_FETCH_UNAVAILABLE', 'A fetch implementation is required for Lemon Squeezy subscription enrichment.');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 30000) {
    fail('LEMON_FETCH_TIMEOUT_INVALID', 'Subscription lookup timeout must be between 1000 and 30000 milliseconds.');
  }

  return Object.freeze(async ({
    subscriptionId,
    customerId,
    expectedStoreId,
    expectedVariantId
  } = {}) => {
    const id = assertString(String(subscriptionId ?? ''), 'subscriptionId', 256);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      let response;
      try {
        response = await fetchImpl(baseUrl.replace(/\/$/, '') + '/subscriptions/' + encodeURIComponent(id), {
          method: 'GET',
          headers: {
            'Accept': 'application/vnd.api+json',
            'Content-Type': 'application/vnd.api+json',
            'Authorization': 'Bearer ' + apiKey.trim()
          },
          signal: controller.signal
        });
      } catch (error) {
        fail('LEMON_SUBSCRIPTION_LOOKUP_FAILED', 'Authoritative subscription lookup failed.', {
          reason: error?.name === 'AbortError' ? 'timeout' : 'network'
        });
      }

      if (!response || response.ok !== true) {
        fail('LEMON_SUBSCRIPTION_LOOKUP_FAILED', 'Authoritative subscription lookup returned a non-success response.', {
          status: response?.status ?? null
        });
      }

      let payload;
      try {
        payload = await response.json();
      } catch {
        fail('LEMON_SUBSCRIPTION_RESPONSE_INVALID', 'Authoritative subscription lookup returned invalid JSON.');
      }

      return assertProviderSubscription(payload, {
        subscriptionId: id,
        customerId,
        expectedStoreId,
        expectedVariantId,
        clock,
        testMode
      });
    } finally {
      clearTimeout(timer);
    }
  });
}

function assertCommercialAlignment(record, payload, attributes, env, {fulfillment = false, testMode = false} = {}) {
  const planConfig = COMMERCIAL_PLANS[record.plan];
  if (!planConfig) fail('LEMON_PLAN_UNSUPPORTED', 'Authority license plan is not present in the WITNESS commercial contract.', {plan: record.plan});

  // Under fulfillment the activation is the source of plan, repository and customer: checkout data is optional and must
  // agree with it when present. Lemon's own customer_id never equals the WITNESS customer id; the binding checks it.
  const custom = customData(payload);
  if (!fulfillment || custom.witness_plan !== undefined) {
    const callbackPlan = resolvePlan(payload);
    if (callbackPlan !== record.plan) {
      fail('LEMON_PLAN_MISMATCH', 'Webhook plan metadata does not match the Authority license plan.', {
        authorityPlan: record.plan,
        callbackPlan
      });
    }
  }

  if (!fulfillment || custom.witness_repository !== undefined) {
    const repository = resolveRepository(payload);
    if (normalizeRepositoryUrl(repository) !== record.repoUrl) {
      fail('LEMON_REPOSITORY_MISMATCH', 'Webhook repository metadata does not match the Authority license repository.');
    }
  }

  if (fulfillment) {
    if (custom.witness_customer_id !== undefined && String(custom.witness_customer_id).trim() !== record.customerId) {
      fail('LEMON_CUSTOMER_MISMATCH', 'Checkout customer metadata does not match the WITNESS customer of the activation.');
    }
  } else {
    const customerId = resolveCustomerId(payload, attributes);
    if (customerId && customerId !== record.customerId) {
      fail('LEMON_CUSTOMER_MISMATCH', 'Lemon Squeezy customer id does not match the Authority license.', {
        authorityCustomerId: record.customerId,
        callbackCustomerId: customerId
      });
    }
  }

  const addOnIds = fulfillment && custom.witness_addon_ids === undefined
    ? [...(Array.isArray(record.addOnIds) ? record.addOnIds : [])].sort()
    : resolveAddOnIds(payload);
  for (const addOnId of addOnIds) {
    if (!COMMERCIAL_ADDONS[addOnId].requiresPlans.includes(record.plan)) {
      fail('LEMON_ADDON_PLAN_INVALID', 'Webhook requested an add-on that is not eligible for the Authority plan.', {
        plan: record.plan,
        addOnId
      });
    }
  }

  const configuredVariant = expectedVariantForPlan(record.plan, env, addOnIds);
  // An order names its variant on its first item; a subscription on itself; an invoice not at all.
  const variantId = attributes.variant_id ?? attributes.first_order_item?.variant_id;
  if (variantId !== undefined && variantId !== null) {
    const providerVariant = Number(variantId);
    if (!Number.isSafeInteger(providerVariant) || providerVariant !== configuredVariant) {
      fail('LEMON_VARIANT_MISMATCH', 'Lemon Squeezy variant id does not match the configured WITNESS plan/add-on variant.', {
        plan: record.plan,
        addOnIds,
        expectedVariantId: configuredVariant,
        callbackVariantId: variantId
      });
    }
  }

  const expectedStoreId = Number(env.WITNESS_LEMONSQUEEZY_STORE_ID);
  if (!Number.isSafeInteger(Number(attributes.store_id)) || Number(attributes.store_id) !== expectedStoreId) {
    fail('LEMON_STORE_MISMATCH', 'Lemon Squeezy store id does not match the configured WITNESS store.', {
      expectedStoreId,
      callbackStoreId: attributes.store_id
    });
  }

  assertTestMode(attributes, testMode);
  return Object.freeze({plan: record.plan, configuredVariant, addOnIds});
}

// A refund names what was refunded and how much. The Authority licence it paid for is left as it is.
function normalizeRefund({eventName, type, id, attributes, record, activation, providerAccount, fulfillment}) {
  const status = assertString(attributes.status, 'attributes.status', 64);
  if (!LEMON_REFUND_STATUSES.includes(status)) {
    fail('LEMON_REFUND_STATUS_INVALID', eventName + ' requires status=refunded or status=partial_refund.', {status});
  }
  const refundedAmount = attributes.refunded_amount;
  if (!Number.isSafeInteger(refundedAmount) || refundedAmount <= 0) {
    fail('LEMON_AMOUNT_INVALID', 'refunded_amount must be a positive integer in minor currency units.');
  }
  // As the earlier refund design on billing/refund-entitlement-policy (26994ad) did: Lemon's status must agree with the
  // amounts, or nothing is recorded. "refunded" is a full refund of the total; "partial_refund" is less than it.
  const total = attributes.total;
  if (!Number.isSafeInteger(total) || total <= 0 || refundedAmount > total ||
      (status === 'refunded' && refundedAmount !== total) || (status === 'partial_refund' && refundedAmount >= total)) {
    fail('LEMON_REFUND_AMBIGUOUS', 'The refund status does not agree with refunded_amount and total; nothing is recorded.', {status});
  }
  const currency = assertString(attributes.currency, 'attributes.currency', 8).toUpperCase();
  if (currency !== COMMERCIAL_CURRENCY) {
    fail('LEMON_CURRENCY_UNSUPPORTED', 'Live Lemon Squeezy billing accepts only the configured commercial currency.', {
      expectedCurrency: COMMERCIAL_CURRENCY,
      receivedCurrency: currency
    });
  }
  const activationId = activation ? activation.activationId : null;
  if (activationId && 'lic_' + activationId !== record.licenseId) {
    fail('LEMON_ACTIVATION_LICENSE_MISMATCH', 'Webhook activation id does not match the Authority license id.');
  }
  const occurredAt = parseIso(attributes.refunded_at || attributes.updated_at || attributes.created_at, 'attributes.updated_at');

  return {
    normalized: Object.freeze({
      schema: BILLING_EVENT_SCHEMA,
      eventId: id,
      idempotencyKey: lemonIdempotencyKey(eventName, id, attributes),
      provider: LEMON_SQUEEZY_PROVIDER,
      type: 'refund.created',
      customerId: record.customerId,
      repository: record.repoUrl,
      currency,
      amountMinor: refundedAmount,
      occurredAt: occurredAt.toISOString(),
      data: {
        licenseId: record.licenseId,
        activationId,
        plan: record.plan,
        lemonEventName: eventName,
        lemonResourceType: type,
        lemonResourceId: id,
        lemonCustomerId: String(attributes.customer_id ?? ''),
        lemonSubscriptionId: providerAccount?.subscriptionId ?? (attributes.subscription_id == null ? null : String(attributes.subscription_id)),
        lemonStatus: status,
        lemonRefunded: Boolean(attributes.refunded),
        lemonTestMode: Boolean(attributes.test_mode)
      }
    }),
    // Without fulfillment there is no activation to record it on; the event is kept in the billing record only.
    authorityMode: fulfillment ? 'refund' : 'observed',
    providerAccount
  };
}

async function normalizeEvent(payload, eventName, {authority, env, subscriptionResolver = null, fulfillmentService = null, testMode = false} = {}) {
  const {type, id, attributes} = eventData(payload, eventName);
  const providerAccount = fulfillmentService ? lemonProviderAccount(eventName, id, attributes) : null;
  const activation = fulfillmentService ? await resolveFulfillmentActivation(payload, providerAccount, fulfillmentService) : null;
  const licenseId = activation ? activation.licenseId : resolveLicenseId(payload);
  const record = await authority.getLicense(licenseId);
  {

    if (!record) fail('LICENSE_NOT_FOUND', 'Authority license referenced by Lemon Squeezy webhook does not exist.', {licenseId});
    const commercial = assertCommercialAlignment(record, payload, attributes, env, {fulfillment: Boolean(fulfillmentService), testMode});

    if (LEMON_SQUEEZY_REFUND_EVENTS.includes(eventName)) {
      return normalizeRefund({eventName, type, id, attributes, record, activation, providerAccount, fulfillment: Boolean(fulfillmentService)});
    }

    if (eventName === 'subscription_payment_success') {
      const status = assertString(attributes.status, 'attributes.status', 64);
      if (status !== 'paid') {
        fail('LEMON_PAYMENT_NOT_FINAL', 'subscription_payment_success requires status=paid.', {status});
      }
      const billingReason = assertString(attributes.billing_reason, 'attributes.billing_reason', 64).toLowerCase();
      if (!['initial', 'renewal'].includes(billingReason)) {
        fail('LEMON_BILLING_REASON_UNSUPPORTED', 'Only initial and renewal invoice reasons are automatically mapped.', {billingReason});
      }
      if (!Number.isSafeInteger(attributes.total) || attributes.total < 0) {
        fail('LEMON_AMOUNT_INVALID', 'Invoice total must be a non-negative integer in minor currency units.');
      }
      const currency = assertString(attributes.currency, 'attributes.currency', 8).toUpperCase();
      if (currency !== COMMERCIAL_CURRENCY) {
        fail('LEMON_CURRENCY_UNSUPPORTED', 'Live Lemon Squeezy billing accepts only the configured commercial currency.', {
          expectedCurrency: COMMERCIAL_CURRENCY,
          receivedCurrency: currency
        });
      }
      const subscriptionId = assertString(String(attributes.subscription_id ?? ''), 'attributes.subscription_id', 256);
      const configuredVariant = commercial.configuredVariant;

      if (fulfillmentService && typeof subscriptionResolver !== 'function') {
        fail('LEMON_SUBSCRIPTION_RESOLVER_REQUIRED', 'Fulfillment-backed Lemon billing requires authoritative subscription enrichment.');
      }

      const subscription = subscriptionResolver
        ? await subscriptionResolver({
            subscriptionId,
            customerId: providerAccount ? providerAccount.customerId : record.customerId,
            expectedStoreId: Number(env.WITNESS_LEMONSQUEEZY_STORE_ID),
            expectedVariantId: configuredVariant
          })
        : null;

      const activationId = activation ? activation.activationId : null;
      if (activationId && 'lic_' + activationId !== record.licenseId) {
        fail('LEMON_ACTIVATION_LICENSE_MISMATCH', 'Webhook activation id does not match the Authority license id.');
      }

      const occurredAt = parseIso(attributes.updated_at || attributes.created_at, 'attributes.updated_at');
      const normalizedData = {
        licenseId: record.licenseId,
        plan: record.plan,
        lemonEventName: eventName,
        lemonResourceType: type,
        lemonResourceId: id,
        lemonCustomerId: String(attributes.customer_id ?? record.customerId),
        lemonSubscriptionId: subscriptionId,
        lemonBillingReason: billingReason,
        lemonVariantId: subscription?.variantId ?? configuredVariant,
        lemonStatus: status,
        lemonTestMode: Boolean(attributes.test_mode)
      };
      if (commercial.addOnIds.length) normalizedData.witnessAddOnIds = commercial.addOnIds;
      if (fulfillmentService) {
        normalizedData.activationId = activationId;
        normalizedData.entitlementExpiresAt = subscription?.entitlementExpiresAt ?? null;
      }
      return {
        normalized: Object.freeze({
          schema: BILLING_EVENT_SCHEMA,
          eventId: id,
          idempotencyKey: 'lemon:' + eventName + ':' + id,
          provider: LEMON_SQUEEZY_PROVIDER,
          type: billingReason === 'initial' ? 'payment.succeeded' : 'subscription.renewed',
          customerId: record.customerId,
          repository: record.repoUrl,
          currency,
          amountMinor: attributes.total,
          occurredAt: occurredAt.toISOString(),
          data: normalizedData
        }),
        authorityMode: 'lease',
        providerAccount
      };
    }

    const occurredAt = parseIso(attributes.updated_at || attributes.created_at, 'attributes.updated_at');
    const activationId = activation ? activation.activationId : null;
    if (activationId && 'lic_' + activationId !== record.licenseId) {
      fail('LEMON_ACTIVATION_LICENSE_MISMATCH', 'Webhook activation id does not match the Authority license id.');
    }

    const normalized = Object.freeze({
      schema: BILLING_EVENT_SCHEMA,
      eventId: id,
      idempotencyKey: 'lemon:' + eventName + ':' + id,
      provider: LEMON_SQUEEZY_PROVIDER,
      type: eventName === 'subscription_cancelled' ? 'subscription.cancelled' : 'subscription.created',
      customerId: record.customerId,
      repository: record.repoUrl,
      currency: COMMERCIAL_CURRENCY,
      amountMinor: 0,
      occurredAt: occurredAt.toISOString(),
      data: {
        licenseId: record.licenseId,
        activationId,
        plan: record.plan,
        lemonEventName: eventName,
        lemonResourceType: type,
        lemonResourceId: id,
        lemonCustomerId: String(attributes.customer_id ?? record.customerId),
        lemonSubscriptionId: String(id),
        lemonProductId: String(attributes.product_id ?? ''),
        lemonVariantId: commercial.configuredVariant,
        lemonStatus: String(attributes.status || ''),
        lemonCancelled: Boolean(attributes.cancelled),
        lemonTestMode: Boolean(attributes.test_mode)
      }
    });

    return {
      normalized,
      authorityMode: eventName === 'subscription_cancelled' ? 'direct' : 'observed',
      providerAccount
    };
  }
}

async function recordObservedEvent(idempotencyStore, event, result) {
  const eventWithHash = {
    ...event,
    eventHash: hashBillingEvent(event)
  };
  return recordBillingEvent(idempotencyStore, eventWithHash, {
    status: 'processed',
    result
  });
}

// What a duplicate delivery reports as its Authority event. A refund changes no Authority state.
function authorityEventFor(type) {
  if (type === 'subscription.cancelled') return 'cancel';
  if (type === 'refund.created') return null;
  return type;
}

export function createLemonSqueezyBillingAdapter({
  idempotencyStore,
  authority,
  signingSecrets,
  leaseOrchestrator = null,
  fulfillmentService = null,
  subscriptionResolver = null,
  env = process.env,
  testMode = false
} = {}) {
  if (typeof testMode !== 'boolean') {
    throw new LicenseAuthorityError('LEMON_TEST_MODE_INVALID', 'Lemon Squeezy adapter testMode must be true or false.');
  }
  if (!authority || typeof authority.getLicense !== 'function' || typeof authority.applyEvent !== 'function') {
    throw new LicenseAuthorityError('LEMON_AUTHORITY_INVALID', 'Lemon Squeezy adapter requires Authority getLicense() and applyEvent().');
  }
  if (!idempotencyStore || typeof idempotencyStore.transaction !== 'function') {
    throw new LicenseAuthorityError('LEMON_IDEMPOTENCY_STORE_INVALID', 'Lemon Squeezy adapter requires the billing idempotency store.');
  }
  if (leaseOrchestrator !== null && (!leaseOrchestrator || typeof leaseOrchestrator.apply !== 'function')) {
    throw new LicenseAuthorityError('LEMON_LEASE_ORCHESTRATOR_INVALID', 'Lemon Squeezy lease orchestration must provide apply().');
  }

  if (fulfillmentService !== null && (!fulfillmentService ||
      ['fulfillPayment', 'fulfillAndDeliverPayment', 'cancelActivation', 'bindProviderAccount', 'findActivationByProviderSubscription', 'recordRefund']
        .some((name) => typeof fulfillmentService[name] !== 'function'))) {
    throw new LicenseAuthorityError(
      'LEMON_FULFILLMENT_INVALID',
      'Lemon Squeezy fulfillment integration requires fulfillPayment(), fulfillAndDeliverPayment(), cancelActivation(), bindProviderAccount(), findActivationByProviderSubscription() and recordRefund().'
    );
  }
  if (subscriptionResolver !== null && typeof subscriptionResolver !== 'function') {
    throw new LicenseAuthorityError('LEMON_SUBSCRIPTION_RESOLVER_INVALID', 'Lemon Squeezy subscription resolver must be a function.');
  }

  return Object.freeze({
    testMode,

    async handleWebhook({rawBody, signature, eventName} = {}) {
      const body = rawBuffer(rawBody);

      // Lemon Squeezy signs the raw request body; verify before parsing.
      const valid = verifyLemonSqueezySignature({
        rawBody: body,
        signature,
        signingSecrets
      });
      if (!valid) fail('LEMON_SIGNATURE_INVALID', 'Lemon Squeezy webhook signature verification failed.');

      const payload = parseJsonAfterSignature(body);
      const resolvedEventName = eventNameFrom(payload, eventName);
      const earlyEvent = eventData(payload, resolvedEventName);
      const earlyIdempotencyKey = lemonIdempotencyKey(resolvedEventName, earlyEvent.id, earlyEvent.attributes);
      const sourceEventHash = crypto.createHash('sha256').update(body).digest('hex');

      const earlyExisting = await idempotencyStore.get(earlyIdempotencyKey);
      if (earlyExisting?.status === 'processed' && earlyExisting?.result?.sourceEventHash) {
        if (earlyExisting.result.sourceEventHash !== sourceEventHash) {
          fail(
            'BILLING_IDEMPOTENCY_CONFLICT',
            'The same Lemon Squeezy idempotency key was reused with different authenticated raw event content.'
          );
        }

        return Object.freeze({
          status: 'duplicate',
          eventHash: earlyExisting.eventHash,
          authorityEvent: earlyExisting.result.authorityEvent || null,
          licenseId: earlyExisting.result.licenseId || null
        });
      }

      const {normalized, authorityMode, providerAccount} = await normalizeEvent(payload, resolvedEventName, {authority, env, subscriptionResolver, fulfillmentService, testMode});
      if (fulfillmentService && providerAccount.subscriptionId) {
        // Binds Lemon's customer and subscription to the activation on first sight; a different pair later is refused.
        // An order has no subscription id; recordRefund checks its customer against the bound pair instead.
        await fulfillmentService.bindProviderAccount({activationId: normalized.data.activationId, providerAccount});
      }

      if (authorityMode === 'observed') {
        const recorded = await recordObservedEvent(idempotencyStore, normalized, {
          authorityState: null,
          authorityEvent: null,
          licenseId: normalized.data.licenseId,
          observedOnly: true
        });
        return Object.freeze({
          status: recorded.action === 'duplicate' ? 'duplicate' : 'processed',
          eventHash: crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex'),
          authorityEvent: null,
          licenseId: normalized.data.licenseId,
          observedOnly: true
        });
      }

      const eventHash = hashBillingEvent(normalized);
      const existing = await idempotencyStore.get(normalized.idempotencyKey);
      if (existing?.sourceEventHash && existing.sourceEventHash !== sourceEventHash) {
        fail(
          'BILLING_IDEMPOTENCY_CONFLICT',
          'The same Lemon Squeezy idempotency key was reused with different authenticated raw event content.'
        );
      }
      if (existing?.status === 'processed' && existing.eventHash === eventHash) {
        return Object.freeze({
          status: 'duplicate',
          eventHash,
          authorityEvent: authorityEventFor(normalized.type),
          licenseId: normalized.data.licenseId
        });
      }
      if (existing && existing.eventHash !== eventHash) {
        fail('BILLING_IDEMPOTENCY_CONFLICT', 'The same Lemon Squeezy idempotency key was reused with different authenticated content.');
      }

      const recorded = await recordBillingEvent(
        idempotencyStore,
        {...normalized, eventHash},
        {status: 'processing', result: {sourceEventHash}}
      );
      if (recorded.action === 'duplicate') {
        return Object.freeze({
          status: 'duplicate',
          eventHash,
          authorityEvent: authorityEventFor(normalized.type),
          licenseId: normalized.data.licenseId
        });
      }

      const metadata = {
        billingProvider: LEMON_SQUEEZY_PROVIDER,
        billingEventId: normalized.eventId,
        billingEventHash: eventHash,
        idempotencyKey: normalized.idempotencyKey,
        lemonEventName: resolvedEventName
      };

      try {
        let updated = null;
        let authorityEvent = null;
        let fulfillmentResult = null;

        if (normalized.type === 'payment.succeeded' || normalized.type === 'subscription.renewed') {
          authorityEvent = normalized.type === 'payment.succeeded' ? 'payment-succeeded' : 'renew';

          if (fulfillmentService) {
            fulfillmentResult = await fulfillmentService.fulfillAndDeliverPayment({
              activationId: normalized.data.activationId,
              payment: {
                authenticated: true,
                provider: LEMON_SQUEEZY_PROVIDER,
                eventId: normalized.eventId,
                eventHash,
                billingReason: normalized.data.lemonBillingReason,
                status: normalized.data.lemonStatus,
                plan: normalized.data.plan,
                customerId: normalized.customerId,
                repository: normalized.repository,
                currency: normalized.currency,
                amountMinor: normalized.amountMinor,
                variantId: String(normalized.data.lemonVariantId),
                addOnIds: normalized.data.witnessAddOnIds || [],
                subscriptionId: normalized.data.lemonSubscriptionId,
                providerCustomerId: providerAccount.customerId,
                entitlementExpiresAt: normalized.data.entitlementExpiresAt
              }
            });
            updated = {
              state: fulfillmentResult.activation?.status === 'fulfilled' || fulfillmentResult.status === 'processed'
                ? 'active'
                : null,
              authorityState: 'active',
              lease: fulfillmentResult.lease
            };
          } else {
            const orchestrator = leaseOrchestrator;
            if (!orchestrator) {
              updated = await authority.applyEvent(normalized.data.licenseId, authorityEvent, {metadata});
            } else {
              updated = await orchestrator.apply({
                licenseId: normalized.data.licenseId,
                authorityEvent,
                operationKey: normalized.idempotencyKey,
                metadata
              });
            }
          }
        } else if (normalized.type === 'subscription.cancelled') {
          authorityEvent = 'cancel';
          if (fulfillmentService) {
            fulfillmentResult = await fulfillmentService.cancelActivation({
              activationId: normalized.data.activationId,
              provider: LEMON_SQUEEZY_PROVIDER,
              reason: 'subscription-cancelled'
            });
            updated = {
              state: fulfillmentResult.activation?.cancellation?.authorityState || 'cancelled',
              authorityState: fulfillmentResult.activation?.cancellation?.authorityState || 'cancelled'
            };
          } else {
            updated = await authority.applyEvent(normalized.data.licenseId, authorityEvent, {metadata});
          }
        } else if (normalized.type === 'refund.created') {
          // Recorded on the activation; no Authority transition. The delivered licence stays valid until its expiresAt.
          fulfillmentResult = await fulfillmentService.recordRefund({
            activationId: normalized.data.activationId,
            refund: {
              provider: LEMON_SQUEEZY_PROVIDER,
              eventKey: normalized.idempotencyKey,
              eventHash,
              providerEvent: resolvedEventName,
              resourceType: normalized.data.lemonResourceType,
              resourceId: normalized.data.lemonResourceId,
              status: normalized.data.lemonStatus,
              refundedAmountMinor: normalized.amountMinor,
              currency: normalized.currency,
              providerCustomerId: providerAccount.customerId,
              subscriptionId: providerAccount.subscriptionId,
              refundedAt: normalized.occurredAt
            }
          });
          updated = {authorityState: fulfillmentResult.authorityState};
        } else {
          fail('LEMON_AUTHORITY_EVENT_UNMAPPED', 'No automatic Authority mapping exists for this Lemon Squeezy event.');
        }

        const authorityState = updated?.state || updated?.authorityState;
        if (typeof authorityState !== 'string' || !authorityState) {
          throw new Error('Lemon Squeezy Authority handler must return state or authorityState.');
        }

        const billingResult = {
          authorityState,
          authorityEvent,
          licenseId: normalized.data.licenseId,
          sourceEventHash,
          ...(updated?.lease ? {lease: updated.lease} : {}),
          ...(fulfillmentResult ? {
            fulfillmentStatus: fulfillmentResult.status,
            ...(fulfillmentResult.license ? {license: fulfillmentResult.license} : {})
          } : {})
        };
        await idempotencyStore.put({
          ...(recorded.record || {}),
          status: 'processed',
          result: billingResult,
          updatedAt: new Date().toISOString()
        });

        return Object.freeze({
          status: 'processed',
          eventHash,
          authorityEvent,
          licenseId: normalized.data.licenseId,
          authorityState,
          ...(updated?.lease ? {lease: updated.lease} : {}),
          ...(fulfillmentResult ? {
            fulfillmentStatus: fulfillmentResult.status,
            ...(fulfillmentResult.license ? {license: fulfillmentResult.license} : {})
          } : {})
        });
      } catch (error) {
        await idempotencyStore.put({
          ...(recorded.record || {}),
          status: 'failed',
          result: {code: error?.code || 'AUTHORITY_EVENT_FAILED'},
          updatedAt: new Date().toISOString()
        });
        throw error;
      }
    }
  });
}
