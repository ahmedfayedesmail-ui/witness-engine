import crypto from 'node:crypto';
import { LicenseAuthorityError } from '../../src/license-authority.js';
import { COMMERCIAL_PLANS } from '../../src/commercial-config.js';
import { normalizeRepositoryUrl } from '../../src/license.js';
import { createBillingAdapter } from './adapter.js';
import { BILLING_EVENT_SCHEMA, createBillingEventEnvelope } from './contracts.js';

export const PAYMOB_BILLING_ADAPTER_CONTRACT = 'witness-paymob-billing-adapter.v1';
export const PAYMOB_PROVIDER = 'paymob';
export const PAYMOB_CURRENCY = 'EGP';
export const PAYMOB_TRANSACTION_CALLBACK_TYPE = 'TRANSACTION';

export const PAYMOB_TRANSACTION_HMAC_FIELDS = Object.freeze([
  'amount_cents',
  'created_at',
  'currency',
  'error_occured',
  'has_parent_transaction',
  'id',
  'integration_id',
  'is_3d_secure',
  'is_auth',
  'is_capture',
  'is_refunded',
  'is_standalone_payment',
  'is_voided',
  'order.id',
  'owner',
  'pending',
  'source_data.pan',
  'source_data.sub_type',
  'source_data.type',
  'success'
]);

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

function assertPlainObject(value, name) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail('PAYMOB_INPUT_INVALID', name + ' must be an object.');
  }
}

function assertString(value, name, max = 2048) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    fail('PAYMOB_INPUT_INVALID', name + ' must be a non-empty string.');
  }
  return value;
}

function paymobString(value, name) {
  if (value === undefined) {
    fail('PAYMOB_HMAC_FIELD_MISSING', 'Paymob HMAC field "' + name + '" is missing.');
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return String(value);
}

function readNested(obj, path, required = true) {
  const parts = path.split('.');
  let current = obj;
  for (const part of parts) {
    if (current === null || current === undefined || !(part in Object(current))) {
      if (required) fail('PAYMOB_HMAC_FIELD_MISSING', 'Paymob callback is missing HMAC field "' + path + '".');
      return undefined;
    }
    current = current[part];
  }
  return current;
}

function buildTransactionHmacMessage(obj) {
  assertPlainObject(obj, 'Paymob transaction object');
  return PAYMOB_TRANSACTION_HMAC_FIELDS
    .map((field) => paymobString(readNested(obj, field), field))
    .join('');
}

function assertHexHmac(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{128}$/i.test(value)) {
    fail('PAYMOB_HMAC_INVALID', 'Paymob HMAC must be a 128-character hexadecimal SHA-512 digest.');
  }
  return value.toLowerCase();
}

function timingSafeHexEqual(expected, received) {
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(received, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function calculatePaymobTransactionHmac(obj, hmacSecret) {
  assertString(hmacSecret, 'PAYMOB_HMAC_SECRET', 4096);
  return crypto.createHmac('sha512', hmacSecret)
    .update(buildTransactionHmacMessage(obj), 'utf8')
    .digest('hex');
}

export function verifyPaymobTransactionHmac({
  obj,
  receivedHmac,
  hmacSecrets
} = {}) {
  if (!Array.isArray(hmacSecrets) || hmacSecrets.length < 1) {
    fail('PAYMOB_HMAC_SECRET_REQUIRED', 'At least one Paymob HMAC secret is required.');
  }
  const received = assertHexHmac(receivedHmac || '');
  for (const secret of hmacSecrets) {
    if (typeof secret !== 'string' || !secret.trim()) continue;
    const expected = calculatePaymobTransactionHmac(obj, secret);
    if (timingSafeHexEqual(expected, received)) return true;
  }
  return false;
}

function readWitnessextra(obj) {
  const extra = obj?.payment_key_claims?.extra;
  assertPlainObject(extra, 'Paymob payment_key_claims.extra');
  return extra;
}

function requiredExtra(extra, key) {
  const value = extra[key];
  if (typeof value !== 'string' || !value.trim() || value.length > 512) {
    fail('PAYMOB_WITNESS_METADATA_REQUIRED', 'Paymob callback extra.' + key + ' is required.');
  }
  return value;
}

function resolveBillingReason(extra) {
  const value = requiredExtra(extra, 'witness_billing_reason');
  if (!['initial', 'renewal'].includes(value)) {
    fail('PAYMOB_BILLING_REASON_INVALID', 'witness_billing_reason must be initial or renewal.');
  }
  return value;
}

function resolveAuthorityEvent(record, billingReason) {
  if (billingReason === 'initial') {
    if (!['pending', 'grace'].includes(record.state)) {
      fail('PAYMOB_INITIAL_STATE_UNSUPPORTED', 'An initial Paymob payment must activate a pending or grace license.', {
        licenseId: record.licenseId,
        state: record.state
      });
    }
    return 'payment.succeeded';
  }

  if (billingReason === 'renewal') {
    if (record.state !== 'active') {
      fail('PAYMOB_RENEWAL_STATE_UNSUPPORTED', 'A renewal Paymob payment requires an active Authority license.', {
        licenseId: record.licenseId,
        state: record.state
      });
    }
    return 'subscription.renewed';
  }

  fail('PAYMOB_BILLING_REASON_INVALID', 'Unsupported Paymob billing reason.');
}

function resolveLicenseContext(obj) {
  const extra = readWitnessextra(obj);
  return Object.freeze({
    licenseId: requiredExtra(extra, 'witness_license_id'),
    customerId: requiredExtra(extra, 'witness_customer_id'),
    repository: requiredExtra(extra, 'witness_repository'),
    plan: requiredExtra(extra, 'witness_plan'),
    billingReason: resolveBillingReason(extra)
  });
}

function assertCommercialAlignment(record, context, obj) {
  const config = COMMERCIAL_PLANS[record.plan];
  if (!config) {
    fail('PAYMOB_PLAN_UNSUPPORTED', 'Authority license plan is not present in WITNESS commercial configuration.', {
      plan: record.plan
    });
  }

  if (context.plan !== record.plan) {
    fail('PAYMOB_PLAN_MISMATCH', 'Paymob WITNESS plan metadata does not match Authority.', {
      authorityPlan: record.plan,
      callbackPlan: context.plan
    });
  }

  if (context.customerId !== record.customerId) {
    fail('PAYMOB_CUSTOMER_MISMATCH', 'Paymob customer metadata does not match Authority.', {
      authorityCustomerId: record.customerId,
      callbackCustomerId: context.customerId
    });
  }

  if (normalizeRepositoryUrl(context.repository) !== record.repoUrl) {
    fail('PAYMOB_REPOSITORY_MISMATCH', 'Paymob repository metadata does not match Authority.');
  }

  if (String(obj.currency).toUpperCase() !== PAYMOB_CURRENCY) {
    fail('PAYMOB_CURRENCY_UNSUPPORTED', 'Paymob adapter accepts only EGP transaction callbacks.', {
      currency: obj.currency
    });
  }

  const expectedMinor = Math.round(config.priceEgpApprox * 100);
  if (!Number.isSafeInteger(obj.amount_cents) || obj.amount_cents < 0) {
    fail('PAYMOB_AMOUNT_INVALID', 'Paymob callback amount_cents must be a non-negative safe integer.');
  }

  if (obj.amount_cents !== expectedMinor) {
    fail('PAYMOB_AMOUNT_MISMATCH', 'Paymob transaction amount does not match the configured WITNESS EGP plan amount.', {
      plan: record.plan,
      expectedAmountMinor: expectedMinor,
      callbackAmountMinor: obj.amount_cents
    });
  }

  return Object.freeze({
    plan: record.plan,
    expectedAmountMinor: expectedMinor
  });
}

async function normalizePaymobTransaction(body, {authority} = {}) {
  assertPlainObject(body, 'Paymob callback body');
  if (body.type !== PAYMOB_TRANSACTION_CALLBACK_TYPE) {
    fail('PAYMOB_CALLBACK_TYPE_UNSUPPORTED', 'Only Paymob TRANSACTION callbacks are enabled.');
  }

  const obj = body.obj;
  assertPlainObject(obj, 'Paymob callback obj');

  const context = resolveLicenseContext(obj);
  const record = await authority.getLicense(context.licenseId);
  if (!record) {
    fail('LICENSE_NOT_FOUND', 'Authority license referenced by Paymob callback does not exist.', {
      licenseId: context.licenseId
    });
  }

  assertCommercialAlignment(record, context, obj);

  if (obj.pending === true) {
    fail('PAYMOB_PAYMENT_PENDING', 'Paymob callback is still pending and is not a final billing event.');
  }

  const success = obj.success === true;
  if (!success && record.state !== 'active') {
    fail('PAYMOB_PAYMENT_FAILURE_STATE_UNSUPPORTED', 'A failed Paymob transaction can only move an active Authority license to grace.', {
      licenseId: record.licenseId,
      state: record.state
    });
  }
  const billingType = success
    ? resolveAuthorityEvent(record, context.billingReason)
    : 'payment.failed';

  const createdAt = assertString(obj.created_at, 'Paymob transaction created_at', 128);
  const observedAt = new Date(createdAt);
  if (Number.isNaN(observedAt.getTime())) {
    fail('PAYMOB_TIMESTAMP_INVALID', 'Paymob transaction created_at is not a valid timestamp.');
  }

  return Object.freeze({
    schema: BILLING_EVENT_SCHEMA,
    eventId: String(obj.id),
    idempotencyKey: String(obj.id),
    provider: PAYMOB_PROVIDER,
    type: billingType,
    customerId: record.customerId,
    repository: record.repoUrl,
    currency: PAYMOB_CURRENCY,
    amountMinor: obj.amount_cents,
    occurredAt: observedAt.toISOString(),
    data: {
      licenseId: record.licenseId,
      plan: record.plan,
      paymobTransactionId: String(obj.id),
      paymobOrderId: String(obj.order.id),
      paymobIntegrationId: Number(obj.integration_id),
      paymobMerchantOrderId: obj.order.merchant_order_id == null ? null : String(obj.order.merchant_order_id),
      paymobSuccess: success,
      paymobPending: Boolean(obj.pending),
      paymobBillingReason: context.billingReason,
      expectedAmountMinor: Math.round(COMMERCIAL_PLANS[record.plan].priceEgpApprox * 100)
    }
  });
}

export function createPaymobBillingAdapter({
  idempotencyStore,
  authority,
  hmacSecrets,
  leaseOrchestrator = null
} = {}) {
  if (!authority || typeof authority.getLicense !== 'function' || typeof authority.applyEvent !== 'function') {
    throw new LicenseAuthorityError('PAYMOB_AUTHORITY_INVALID', 'Paymob adapter requires an Authority instance.');
  }
  if (leaseOrchestrator !== null && (!leaseOrchestrator || typeof leaseOrchestrator.apply !== 'function')) {
    throw new LicenseAuthorityError('PAYMOB_LEASE_ORCHESTRATOR_INVALID', 'Paymob lease orchestration must provide apply().');
  }

  return Object.freeze({
    async handleTransactionCallback({body, receivedHmac} = {}) {
      assertPlainObject(body, 'Paymob callback body');

      const valid = verifyPaymobTransactionHmac({
        obj: body.obj,
        receivedHmac,
        hmacSecrets
      });

      if (!valid) {
        fail('PAYMOB_HMAC_INVALID', 'Paymob callback HMAC verification failed.');
      }

      const normalized = await normalizePaymobTransaction(body, {authority});
      const envelope = createBillingEventEnvelope(normalized, {
        signature: receivedHmac,
        verification: {
          contract: PAYMOB_BILLING_ADAPTER_CONTRACT,
          callbackType: PAYMOB_TRANSACTION_CALLBACK_TYPE,
          paymobTransactionId: normalized.data.paymobTransactionId,
          hmacVerified: true
        }
      });

      const billingAdapter = createBillingAdapter({
        idempotencyStore,
        authority,
        trustedProviders: [PAYMOB_PROVIDER],
        applyAuthorityEvent: leaseOrchestrator
          ? (licenseId, authorityEvent, {metadata}) =>
            leaseOrchestrator.apply({
              licenseId,
              authorityEvent,
              operationKey: metadata.idempotencyKey,
              metadata
            })
          : null,
        verifyProviderSignature: ({signature}) => signature === receivedHmac
      });

      return billingAdapter.accept(envelope);
    }
  });
}

export function createPaymobTestHmac(obj, secret) {
  return calculatePaymobTransactionHmac(obj, secret);
}
