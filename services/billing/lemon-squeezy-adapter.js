import crypto from 'node:crypto';
import { LicenseAuthorityError } from '../../src/license-authority.js';
import { COMMERCIAL_CURRENCY, COMMERCIAL_PLANS } from '../../src/commercial-config.js';
import { normalizeRepositoryUrl } from '../../src/license.js';
import { recordBillingEvent } from './idempotency-store.js';
import { BILLING_EVENT_SCHEMA, hashBillingEvent } from './contracts.js';

export const LEMON_SQUEEZY_BILLING_ADAPTER_CONTRACT = 'witness-lemonsqueezy-billing-adapter.v1';
export const LEMON_SQUEEZY_PROVIDER = 'lemon-squeezy';
export const LEMON_SQUEEZY_SIGNATURE_HEADER = 'X-Signature';
export const LEMON_SQUEEZY_EVENT_HEADER = 'X-Event-Name';

export const LEMON_SQUEEZY_SUPPORTED_EVENTS = Object.freeze([
  'subscription_created',
  'subscription_payment_success',
  'subscription_cancelled'
]);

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

  const expectedType = eventName === 'subscription_payment_success' ? 'subscription-invoices' : 'subscriptions';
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

function parseIso(value, name) {
  const text = assertString(value, name, 128);
  const time = Date.parse(text);
  if (!Number.isFinite(time)) fail('LEMON_TIMESTAMP_INVALID', name + ' must be ISO-8601.');
  return new Date(time);
}

function expectedVariantForPlan(plan, env) {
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

function assertTestMode(attributes) {
  if (attributes.test_mode !== false) {
    fail('LEMON_TEST_MODE_UNSAFE', 'Live Lemon Squeezy billing accepts only test_mode=false webhook objects.');
  }
}

function assertCommercialAlignment(record, payload, attributes, env) {
  const planConfig = COMMERCIAL_PLANS[record.plan];
  if (!planConfig) fail('LEMON_PLAN_UNSUPPORTED', 'Authority license plan is not present in the WITNESS commercial contract.', {plan: record.plan});

  const callbackPlan = resolvePlan(payload);
  if (callbackPlan !== record.plan) {
    fail('LEMON_PLAN_MISMATCH', 'Webhook plan metadata does not match the Authority license plan.', {
      authorityPlan: record.plan,
      callbackPlan
    });
  }

  const repository = resolveRepository(payload);
  if (normalizeRepositoryUrl(repository) !== record.repoUrl) {
    fail('LEMON_REPOSITORY_MISMATCH', 'Webhook repository metadata does not match the Authority license repository.');
  }

  const customerId = resolveCustomerId(payload, attributes);
  if (customerId && customerId !== record.customerId) {
    fail('LEMON_CUSTOMER_MISMATCH', 'Lemon Squeezy customer id does not match the Authority license.', {
      authorityCustomerId: record.customerId,
      callbackCustomerId: customerId
    });
  }

  const configuredVariant = expectedVariantForPlan(record.plan, env);
  if (attributes.variant_id !== undefined && attributes.variant_id !== null) {
    const providerVariant = Number(attributes.variant_id);
    if (!Number.isSafeInteger(providerVariant) || providerVariant !== configuredVariant) {
      fail('LEMON_VARIANT_MISMATCH', 'Lemon Squeezy variant id does not match the configured WITNESS plan variant.', {
        plan: record.plan,
        expectedVariantId: configuredVariant,
        callbackVariantId: attributes.variant_id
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

  assertTestMode(attributes);
  return Object.freeze({plan: record.plan, configuredVariant});
}

function normalizeEvent(payload, eventName, {authority, env} = {}) {
  const {type, id, attributes} = eventData(payload, eventName);
  const licenseId = resolveLicenseId(payload);
  return authority.getLicense(licenseId).then((record) => {
    if (!record) fail('LICENSE_NOT_FOUND', 'Authority license referenced by Lemon Squeezy webhook does not exist.', {licenseId});
    const commercial = assertCommercialAlignment(record, payload, attributes, env);

    if (eventName === 'subscription_payment_success') {
      const status = assertString(attributes.status, 'attributes.status', 64);
      if (status !== 'paid') {
        fail('LEMON_PAYMENT_NOT_FINAL', 'subscription_payment_success requires status=paid.', {status});
      }
      const billingReason = assertString(attributes.billing_reason, 'attributes.billing_reason', 64);
      const authorityType = billingReason === 'initial'
        ? 'payment.succeeded'
        : billingReason === 'renewal'
          ? 'subscription.renewed'
          : null;
      if (!authorityType) {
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
      const occurredAt = parseIso(attributes.updated_at || attributes.created_at, 'attributes.updated_at');
      return {
        normalized: Object.freeze({
          schema: BILLING_EVENT_SCHEMA,
          eventId: id,
          idempotencyKey: 'lemon:' + eventName + ':' + id,
          provider: LEMON_SQUEEZY_PROVIDER,
          type: authorityType,
          customerId: record.customerId,
          repository: record.repoUrl,
          currency,
          amountMinor: attributes.total,
          occurredAt: occurredAt.toISOString(),
          data: {
            licenseId: record.licenseId,
            plan: record.plan,
            lemonEventName: eventName,
            lemonResourceType: type,
            lemonResourceId: id,
            lemonCustomerId: String(attributes.customer_id ?? record.customerId),
            lemonSubscriptionId: String(attributes.subscription_id ?? ''),
            lemonBillingReason: billingReason,
            lemonVariantId: commercial.configuredVariant,
            lemonStatus: status,
            lemonTestMode: Boolean(attributes.test_mode)
          }
        }),
        authorityMode: 'lease'
      };
    }

    const occurredAt = parseIso(attributes.updated_at || attributes.created_at, 'attributes.updated_at');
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
      authorityMode: eventName === 'subscription_cancelled' ? 'direct' : 'observed'
    };
  });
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

export function createLemonSqueezyBillingAdapter({
  idempotencyStore,
  authority,
  signingSecrets,
  leaseOrchestrator = null,
  env = process.env
} = {}) {
  if (!authority || typeof authority.getLicense !== 'function' || typeof authority.applyEvent !== 'function') {
    throw new LicenseAuthorityError('LEMON_AUTHORITY_INVALID', 'Lemon Squeezy adapter requires Authority getLicense() and applyEvent().');
  }
  if (!idempotencyStore || typeof idempotencyStore.transaction !== 'function') {
    throw new LicenseAuthorityError('LEMON_IDEMPOTENCY_STORE_INVALID', 'Lemon Squeezy adapter requires the billing idempotency store.');
  }
  if (leaseOrchestrator !== null && (!leaseOrchestrator || typeof leaseOrchestrator.apply !== 'function')) {
    throw new LicenseAuthorityError('LEMON_LEASE_ORCHESTRATOR_INVALID', 'Lemon Squeezy lease orchestration must provide apply().');
  }

  return Object.freeze({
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
      const {normalized, authorityMode} = await normalizeEvent(payload, resolvedEventName, {authority, env});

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
      if (existing?.status === 'processed' && existing.eventHash === eventHash) {
        return Object.freeze({
          status: 'duplicate',
          eventHash,
          authorityEvent: normalized.type === 'subscription.cancelled' ? 'cancel' : normalized.type,
          licenseId: normalized.data.licenseId
        });
      }
      if (existing && existing.eventHash !== eventHash) {
        fail('BILLING_IDEMPOTENCY_CONFLICT', 'The same Lemon Squeezy idempotency key was reused with different authenticated content.');
      }

      const recorded = await recordBillingEvent(idempotencyStore, {...normalized, eventHash}, {status: 'processing'});
      if (recorded.action === 'duplicate') {
        return Object.freeze({
          status: 'duplicate',
          eventHash,
          authorityEvent: normalized.type === 'subscription.cancelled' ? 'cancel' : normalized.type,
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
        let updated;
        let authorityEvent;
        if (normalized.type === 'payment.succeeded') {
          authorityEvent = 'payment-succeeded';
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
        } else if (normalized.type === 'subscription.renewed') {
          authorityEvent = 'renew';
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
        } else if (normalized.type === 'subscription.cancelled') {
          authorityEvent = 'cancel';
          updated = await authority.applyEvent(normalized.data.licenseId, authorityEvent, {metadata});
        } else {
          fail('LEMON_AUTHORITY_EVENT_UNMAPPED', 'No automatic Authority mapping exists for this Lemon Squeezy event.');
        }

        const authorityState = updated.state || updated.authorityState;
        if (typeof authorityState !== 'string' || !authorityState) {
          throw new Error('Lemon Squeezy Authority handler must return state or authorityState.');
        }

        const billingResult = {authorityState, authorityEvent, licenseId: normalized.data.licenseId, ...(updated.lease ? {lease: updated.lease} : {})};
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
          ...(updated.lease ? {lease: updated.lease} : {})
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

export { createMemoryBillingIdempotencyStore, recordBillingEvent };
