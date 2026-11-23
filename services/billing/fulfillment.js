import crypto from 'node:crypto';
import { COMMERCIAL_CURRENCY, COMMERCIAL_PLANS, COMMERCIAL_ADDONS, ownEntry, unavailableOffers } from '../../src/commercial-config.js';
import { normalizeRepositoryUrl } from '../../src/license.js';
import { LicenseAuthorityError } from '../../src/license-authority.js';

export const LICENSE_FULFILLMENT_CONTRACT = 'witness-billing-fulfillment.v1';
export const REPOSITORY_BINDING_SCHEMA = 'witness-repository-binding.v1';
export const LICENSE_DELIVERY_CONTRACT = 'witness-license-delivery.v1';

const STATES = new Set(['prepared', 'fulfilled', 'delivered', 'cancelled']);
const BILLING_REASONS = new Set(['initial', 'renewal']);
export const DEFAULT_DELIVERY_SENDING_STALE_MS = 60_000;
const MAX_DELIVERY_SENDING_STALE_MS = 300_000;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

function assertString(value, name, max = 512) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    fail('FULFILLMENT_INPUT_INVALID', name + ' must be a non-empty bounded string.');
  }
  return value.trim();
}

function assertEmail(value) {
  const email = assertString(value, 'customerEmail', 320).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    fail('FULFILLMENT_EMAIL_INVALID', 'customerEmail is not a valid email address.');
  }
  return email;
}

function parseIso(value, name) {
  const text = assertString(value, name, 128);
  const time = Date.parse(text);
  if (!Number.isFinite(time)) fail('FULFILLMENT_TIMESTAMP_INVALID', name + ' must be ISO-8601.');
  return new Date(time);
}

function assertClock(clock) {
  const now = clock();
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    fail('FULFILLMENT_CLOCK_INVALID', 'Fulfillment clock must return a valid Date.');
  }
  return now;
}

function assertPlan(plan) {
  if (!plan || !ownEntry(COMMERCIAL_PLANS, plan)) {
    fail('FULFILLMENT_PLAN_UNSUPPORTED', 'Unsupported WITNESS commercial plan: ' + String(plan));
  }
  return COMMERCIAL_PLANS[plan];
}

function normalizeAddOnIds(value, plan) {
  const ids = value === undefined || value === null ? [] : value;
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !id.trim() || !ownEntry(COMMERCIAL_ADDONS, id.trim()))) {
    fail('FULFILLMENT_ADDON_INVALID', 'payment/add-on ids must contain only supported WITNESS add-ons.');
  }
  const unique = [...new Set(ids.map((id) => id.trim()))];
  for (const id of unique) {
    if (!COMMERCIAL_ADDONS[id].requiresPlans.includes(plan)) {
      fail('FULFILLMENT_ADDON_PLAN_INVALID', 'Add-on "' + id + '" is not eligible for plan "' + plan + '".');
    }
  }
  return unique.sort();
}

function expectedAmountMinor({plan, billingReason, addOnIds = []}) {
  const config = ownEntry(COMMERCIAL_PLANS, plan);
  if (!config) fail('FULFILLMENT_PLAN_UNSUPPORTED', 'Unsupported WITNESS commercial plan: ' + String(plan));

  let amountMinor = Math.round(config.priceUsd * 100);
  if (billingReason === 'initial') {
    for (const addOnId of addOnIds) {
      const addOn = COMMERCIAL_ADDONS[addOnId];
      if (addOn?.billingType === 'one-time') amountMinor += Math.round(addOn.priceUsd * 100);
    }
  }
  return amountMinor;
}

function addOnPayload(addOnIds) {
  return addOnIds.map((id) => ({
    id,
    features: [...COMMERCIAL_ADDONS[id].features],
    billingType: COMMERCIAL_ADDONS[id].billingType
  }));
}

function assertCustomerId(value) {
  return assertString(String(value ?? ''), 'customerId', 256);
}

function assertActivationId(value) {
  const activationId = assertString(value, 'activationId', 128);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(activationId)) {
    fail('FULFILLMENT_ACTIVATION_ID_INVALID', 'activationId contains unsupported characters.');
  }
  return activationId;
}

function assertEventHash(value) {
  const hash = assertString(value, 'payment.eventHash', 128).toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hash)) {
    fail('FULFILLMENT_EVENT_HASH_INVALID', 'payment.eventHash must be a SHA-256 hex digest.');
  }
  return hash;
}

function validateRepositoryBinding(binding, repoUrl, now) {
  if (!binding || typeof binding !== 'object' || Array.isArray(binding)) {
    fail('FULFILLMENT_REPOSITORY_BINDING_REQUIRED', 'A verified repository binding assertion is required.');
  }
  if (binding.schema !== REPOSITORY_BINDING_SCHEMA || binding.status !== 'verified') {
    fail('FULFILLMENT_REPOSITORY_BINDING_UNVERIFIED', 'Repository binding must be a verified witness-repository-binding.v1 assertion.');
  }

  let boundRepo;
  try {
    boundRepo = normalizeRepositoryUrl(binding.repoUrl);
  } catch {
    fail('FULFILLMENT_REPOSITORY_BINDING_INVALID', 'Repository binding repoUrl is not a valid GitHub repository URL.');
  }

  if (boundRepo !== repoUrl) {
    fail('FULFILLMENT_REPOSITORY_BINDING_MISMATCH', 'Verified repository binding does not match the requested repository.');
  }

  assertString(binding.method, 'repositoryBinding.method', 128);
  assertString(binding.proofId, 'repositoryBinding.proofId', 256);
  const verifiedAt = parseIso(binding.verifiedAt, 'repositoryBinding.verifiedAt');

  if (verifiedAt.getTime() > now.getTime() + 300_000) {
    fail('FULFILLMENT_REPOSITORY_BINDING_TIME_INVALID', 'Repository binding cannot be verified materially in the future.');
  }

  return Object.freeze({
    schema: REPOSITORY_BINDING_SCHEMA,
    status: 'verified',
    repoUrl,
    method: binding.method.trim(),
    proofId: binding.proofId.trim(),
    verifiedAt: verifiedAt.toISOString()
  });
}

// The provider assigns its own customer and subscription ids at checkout, after the activation exists, so the WITNESS
// customer id can never equal them. The first authenticated provider event binds them to the activation; every later
// event for that activation must carry the same pair.
function normalizeProviderAccount(account) {
  if (!account || typeof account !== 'object' || Array.isArray(account)) {
    fail('FULFILLMENT_PROVIDER_ACCOUNT_INVALID', 'Provider account binding must be an object.');
  }
  return Object.freeze({
    provider: assertString(account.provider, 'providerAccount.provider', 128),
    customerId: assertString(String(account.customerId ?? ''), 'providerAccount.customerId', 128),
    subscriptionId: assertString(String(account.subscriptionId ?? ''), 'providerAccount.subscriptionId', 128)
  });
}

function assertBoundProviderAccount(record, account) {
  const bound = record.providerAccount;
  if (!bound) return;
  if (bound.provider !== account.provider ||
      bound.customerId !== account.customerId ||
      bound.subscriptionId !== account.subscriptionId) {
    fail('FULFILLMENT_PROVIDER_ACCOUNT_MISMATCH', 'The provider customer or subscription does not match the one bound to this activation.', {
      activationId: record.activationId,
      provider: account.provider
    });
  }
}

function providerSubscriptionLockKey(provider, subscriptionId) {
  return 'provider-subscription:' + crypto.createHash('sha256').update(provider + '\u0000' + subscriptionId).digest('hex').slice(0, 32);
}

const REFUND_STATUSES = new Set(['refunded', 'partial_refund']);

// An authenticated provider refund, as the billing adapter reports it. An order refund names no subscription.
function validateRefund(refund) {
  if (!refund || typeof refund !== 'object' || Array.isArray(refund)) {
    fail('FULFILLMENT_REFUND_INVALID', 'An authenticated refund is required.');
  }
  const status = assertString(refund.status, 'refund.status', 64);
  if (!REFUND_STATUSES.has(status)) {
    fail('FULFILLMENT_REFUND_INVALID', 'refund.status must be refunded or partial_refund.');
  }
  if (!Number.isSafeInteger(refund.refundedAmountMinor) || refund.refundedAmountMinor <= 0) {
    fail('FULFILLMENT_REFUND_INVALID', 'refund.refundedAmountMinor must be a positive integer in minor currency units.');
  }
  const currency = assertString(refund.currency, 'refund.currency', 8).toUpperCase();
  if (currency !== COMMERCIAL_CURRENCY) {
    fail('FULFILLMENT_CURRENCY_UNSUPPORTED', 'Refund currency does not match the WITNESS commercial contract.');
  }
  return Object.freeze({
    provider: assertString(refund.provider, 'refund.provider', 128),
    eventKey: assertString(refund.eventKey, 'refund.eventKey', 256),
    eventHash: assertEventHash(refund.eventHash),
    providerEvent: assertString(refund.providerEvent, 'refund.providerEvent', 128),
    resourceType: assertString(refund.resourceType, 'refund.resourceType', 64),
    resourceId: assertString(String(refund.resourceId ?? ''), 'refund.resourceId', 128),
    status,
    refundedAmountMinor: refund.refundedAmountMinor,
    currency,
    providerCustomerId: assertString(String(refund.providerCustomerId ?? ''), 'refund.providerCustomerId', 128),
    subscriptionId: refund.subscriptionId === null || refund.subscriptionId === undefined
      ? null
      : assertString(String(refund.subscriptionId), 'refund.subscriptionId', 128),
    refundedAt: parseIso(refund.refundedAt, 'refund.refundedAt').toISOString()
  });
}

async function validatePayment(record, payment, now, variantResolver) {
  if (!payment || typeof payment !== 'object' || Array.isArray(payment)) {
    fail('FULFILLMENT_PAYMENT_INVALID', 'Authenticated payment context is required.');
  }
  if (payment.authenticated !== true) {
    fail('FULFILLMENT_PAYMENT_UNAUTHENTICATED', 'Fulfillment accepts only provider-authenticated payment events.');
  }

  const provider = assertString(payment.provider, 'payment.provider', 128);
  const eventId = assertString(payment.eventId, 'payment.eventId', 256);
  const eventHash = assertEventHash(payment.eventHash);
  const billingReason = assertString(payment.billingReason, 'payment.billingReason', 64).toLowerCase();

  if (!BILLING_REASONS.has(billingReason)) {
    fail('FULFILLMENT_BILLING_REASON_INVALID', 'Only initial and renewal payments can fulfill a license.');
  }

  const status = assertString(payment.status, 'payment.status', 64).toLowerCase();
  if (status !== 'paid') {
    fail('FULFILLMENT_PAYMENT_NOT_FINAL', 'Only paid provider events can fulfill a WITNESS license.');
  }

  const plan = assertString(payment.plan, 'payment.plan', 128);
  if (plan !== record.plan) {
    fail('FULFILLMENT_PLAN_MISMATCH', 'Payment plan does not match the prepared activation.', {
      activationPlan: record.plan,
      paymentPlan: plan
    });
  }

  const customerId = assertCustomerId(payment.customerId);
  if (customerId !== record.customerId) {
    fail('FULFILLMENT_CUSTOMER_MISMATCH', 'Payment customer does not match the prepared activation.');
  }

  let repository;
  try {
    repository = normalizeRepositoryUrl(assertString(payment.repository, 'payment.repository', 512));
  } catch {
    fail('FULFILLMENT_REPOSITORY_INVALID', 'Payment repository is not a valid GitHub repository URL.');
  }

  if (repository !== record.repoUrl) {
    fail('FULFILLMENT_REPOSITORY_MISMATCH', 'Payment repository does not match the prepared activation.');
  }

  const currency = assertString(payment.currency, 'payment.currency', 8).toUpperCase();
  if (currency !== COMMERCIAL_CURRENCY) {
    fail('FULFILLMENT_CURRENCY_UNSUPPORTED', 'Payment currency does not match the WITNESS commercial contract.', {
      expectedCurrency: COMMERCIAL_CURRENCY,
      receivedCurrency: currency
    });
  }

  const amountMinor = payment.amountMinor;
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) {
    fail('FULFILLMENT_AMOUNT_INVALID', 'payment.amountMinor must be a non-negative integer in minor currency units.');
  }

  const paymentAddOnIds = normalizeAddOnIds(payment.addOnIds, record.plan);
  const expectedAmount = expectedAmountMinor({
    plan: record.plan,
    billingReason,
    addOnIds: paymentAddOnIds
  });
  if (amountMinor !== expectedAmount) {
    fail(
      'FULFILLMENT_AMOUNT_MISMATCH',
      'Payment amount does not exactly match the configured WITNESS commercial contract.',
      {expectedAmountMinor: expectedAmount, receivedAmountMinor: amountMinor, billingReason}
    );
  }
  const recordAddOnIds = normalizeAddOnIds(record.addOnIds || [], record.plan);
  if (JSON.stringify(paymentAddOnIds) !== JSON.stringify(recordAddOnIds)) {
    fail('FULFILLMENT_ADDON_MISMATCH', 'Payment add-ons do not match the prepared activation.', {
      activationAddOnIds: recordAddOnIds,
      paymentAddOnIds
    });
  }

  const variantId = assertString(String(payment.variantId ?? ''), 'payment.variantId', 128);
  if (record.plan !== 'free') {
    if (typeof variantResolver !== 'function') {
      fail('FULFILLMENT_VARIANT_RESOLVER_REQUIRED', 'Paid-plan fulfillment requires a configured provider variant resolver.');
    }
    const expectedVariantId = await variantResolver({
      provider,
      plan: record.plan,
      addOnIds: recordAddOnIds,
      billingReason
    });
    const expectedText = assertString(String(expectedVariantId ?? ''), 'expectedVariantId', 128);
    if (variantId !== expectedText) {
      fail('FULFILLMENT_PAYMENT_VARIANT_MISMATCH', 'Payment variant does not match the configured provider variant.', {
        provider,
        plan: record.plan,
        expectedVariantId: expectedText,
        receivedVariantId: variantId
      });
    }
  }

  const entitlementExpiresAt = parseIso(payment.entitlementExpiresAt, 'payment.entitlementExpiresAt');
  if (entitlementExpiresAt.getTime() <= now.getTime()) {
    fail('FULFILLMENT_ENTITLEMENT_EXPIRY_INVALID', 'payment.entitlementExpiresAt must be after the Authority clock.');
  }

  return Object.freeze({
    provider,
    eventId,
    eventHash,
    billingReason,
    status,
    plan,
    customerId,
    repository,
    currency,
    amountMinor,
    variantId,
    addOnIds: recordAddOnIds,
    entitlementExpiresAt: entitlementExpiresAt.toISOString(),
    subscriptionId: payment.subscriptionId ? assertString(payment.subscriptionId, 'payment.subscriptionId', 256) : null,
    providerCustomerId: payment.providerCustomerId ? assertString(String(payment.providerCustomerId), 'payment.providerCustomerId', 128) : null
  });
}

export function createMemoryLicenseFulfillmentStore() {
  const records = new Map();
  let transactionTail = Promise.resolve();

  const findByProviderSubscription = async ({provider, subscriptionId} = {}) => {
    const matches = [...records.values()].filter((record) =>
      record.providerAccount?.provider === provider && record.providerAccount?.subscriptionId === subscriptionId);
    if (matches.length > 1) {
      fail('FULFILLMENT_PROVIDER_SUBSCRIPTION_AMBIGUOUS', 'More than one activation is bound to the same provider subscription.');
    }
    return matches.length ? clone(matches[0]) : null;
  };

  const api = {
    async get(activationId) {
      return records.has(activationId) ? clone(records.get(activationId)) : null;
    },

    findByProviderSubscription,

    async put(record) {
      if (!record || typeof record !== 'object') {
        fail('FULFILLMENT_STORE_RECORD_INVALID', 'Fulfillment store record must be an object.');
      }
      if (!STATES.has(record.status)) {
        fail('FULFILLMENT_STORE_STATE_INVALID', 'Fulfillment record has an unsupported state.');
      }
      records.set(record.activationId, clone(record));
      return clone(record);
    },

    async transaction(work) {
      if (typeof work !== 'function') {
        fail('FULFILLMENT_TRANSACTION_INVALID', 'Fulfillment transaction callback must be a function.');
      }

      const execute = transactionTail.then(async () => {
        const before = new Map([...records.entries()].map(([key, value]) => [key, clone(value)]));
        const tx = Object.freeze({
          get: api.get,
          put: api.put,
          findByProviderSubscription,
          async lock() {}
        });

        try {
          return await work(tx);
        } catch (error) {
          records.clear();
          for (const [key, value] of before.entries()) records.set(key, value);
          throw error;
        }
      });

      transactionTail = execute.catch(() => {});
      return execute;
    },

    async list() {
      return [...records.values()].map(clone);
    }
  };

  return Object.freeze(api);
}

export function assertLicenseDeliveryBoundary(provider) {
  if (!provider || typeof provider !== 'object' || typeof provider.send !== 'function') {
    fail(
      'FULFILLMENT_DELIVERY_PROVIDER_INVALID',
      'License delivery provider must implement send({deliveryId,to,subject,text,license,activationId}).'
    );
  }
  return provider;
}

export function createMemoryLicenseDeliverySink() {
  const sent = new Map();
  return Object.freeze({
    async send(message) {
      assertString(message?.deliveryId, 'deliveryId', 256);
      assertEmail(message?.to);
      assertString(message?.subject, 'subject', 256);
      assertString(message?.text, 'text', 20000);

      if (!message.license || typeof message.license !== 'object') {
        fail('FULFILLMENT_DELIVERY_LICENSE_REQUIRED', 'Delivery message requires the signed WITNESS license.');
      }

      if (sent.has(message.deliveryId)) {
        return Object.freeze({status: 'duplicate', messageId: sent.get(message.deliveryId).messageId});
      }

      const messageId = 'msg_' + crypto.randomUUID();
      sent.set(message.deliveryId, {
        messageId,
        to: message.to,
        subject: message.subject,
        text: message.text,
        license: clone(message.license),
        attachments: clone(message.attachments || [])
      });

      return Object.freeze({status: 'sent', messageId});
    },

    async list() {
      return [...sent.entries()].map(([deliveryId, message]) => ({
        deliveryId,
        ...clone(message)
      }));
    }
  });
}

function buildDeliveryMessage(record) {
  const deliveryId = 'witness-license:' + record.activationId + ':' + record.latestPayment.eventId;
  const licenseText = JSON.stringify(record.license, null, 2) + '\n';
  const expiry = record.license.payload.expiresAt;

  const text = [
    'Your WITNESS Engine license is ready.',
    '',
    'Plan: ' + record.plan,
    'Repository: ' + record.repoUrl,
    'License ID: ' + record.license.payload.licenseId,
    'Valid until: ' + expiry,
    '',
    'The signed license is attached as witness-license.json.',
    'WITNESS verifies the license locally using the trusted Ed25519 public key.',
    '',
    'Keep this file private. Do not modify it after delivery.'
  ].join('\n');

  return Object.freeze({
    deliveryId,
    activationId: record.activationId,
    to: record.customerEmail,
    subject: 'Your WITNESS ' + record.plan + ' license',
    text,
    license: clone(record.license),
    attachments: Object.freeze([
      Object.freeze({
        filename: 'witness-license.json',
        contentType: 'application/json',
        content: licenseText
      })
    ])
  });
}

/**
 * @typedef {import('../../src/server/billing/fulfillment').LicenseAuthorityContract} LicenseAuthorityContract
 * @typedef {import('../../src/server/billing/fulfillment').FulfillmentStoreContract} FulfillmentStoreContract
 * @typedef {import('../../src/server/billing/fulfillment').LicenseDeliveryProvider} LicenseDeliveryProvider
 */

/**
 * Construct the commercial fulfillment service around the Authority, persistence, and optional email provider.
 *
 * @param {{
 *   authority: LicenseAuthorityContract,
 *   store?: FulfillmentStoreContract,
 *   deliveryProvider?: LicenseDeliveryProvider | null,
 *   variantResolver?: unknown,
 *   clock?: () => Date,
 *   deliverySendingStaleMs?: number,
 *   allowUnavailableOffers?: boolean
 * }} options
 */
export function createLicenseFulfillmentService({
  authority,
  store = createMemoryLicenseFulfillmentStore(),
  deliveryProvider = null,
  variantResolver = null,
  clock = () => new Date(),
  deliverySendingStaleMs = DEFAULT_DELIVERY_SENDING_STALE_MS,
  // Only the tests of the frozen Enterprise Shield and Protection Engine purchase paths set this; the live runtime does not.
  allowUnavailableOffers = false
} = {}) {
  if (!authority ||
      typeof authority.createLicense !== 'function' ||
      typeof authority.getLicense !== 'function' ||
      typeof authority.applyEventAndIssueLease !== 'function' ||
      typeof authority.issueLicense !== 'function' ||
      typeof authority.issueLicenseForLease !== 'function' ||
      typeof authority.applyEvent !== 'function') {
    fail('FULFILLMENT_AUTHORITY_INVALID', 'License fulfillment requires the complete Authority issuance contract.');
  }

  if (!store ||
      typeof store.get !== 'function' ||
      typeof store.put !== 'function' ||
      typeof store.transaction !== 'function') {
    fail('FULFILLMENT_STORE_INVALID', 'License fulfillment store must provide get(), put() and transaction().');
  }

  const initialClock = assertClock(clock);

  if (!Number.isSafeInteger(deliverySendingStaleMs) ||
      deliverySendingStaleMs < 1_000 ||
      deliverySendingStaleMs > MAX_DELIVERY_SENDING_STALE_MS) {
    fail(
      'FULFILLMENT_DELIVERY_STALE_TIMEOUT_INVALID',
      'deliverySendingStaleMs must be between 1000 and ' + MAX_DELIVERY_SENDING_STALE_MS + ' milliseconds.'
    );
  }

  if (deliveryProvider !== null) assertLicenseDeliveryBoundary(deliveryProvider);
  void initialClock;

  async function prepareActivation({
    activationId,
    customerId,
    customerEmail,
    plan,
    repoUrl,
    repositoryBinding,
    addOnIds = []
  } = {}) {
    const id = assertActivationId(activationId);
    const customer = assertCustomerId(customerId);
    const email = assertEmail(customerEmail);
    const config = assertPlan(plan);
    const normalizedAddOnIds = normalizeAddOnIds(addOnIds, config.plan);
    // A purchase starts here, so an offer that is not on sale (commercial-config availability) is refused before any
    // Authority licence or checkout metadata exists. Renewals of activations prepared earlier do not pass through here.
    const closed = unavailableOffers({plan: config.plan, addOnIds: normalizedAddOnIds});
    if (closed.length && allowUnavailableOffers !== true) {
      fail('FULFILLMENT_OFFER_UNAVAILABLE', closed.map((offer) => offer.displayName + ' is not on sale: ' + (offer.reason || offer.availability)).join(' '), {offers: closed});
    }

    let normalizedRepo;
    try {
      normalizedRepo = normalizeRepositoryUrl(assertString(repoUrl, 'repoUrl', 512));
    } catch {
      fail('FULFILLMENT_REPOSITORY_INVALID', 'repoUrl is not a valid GitHub repository URL.');
    }

    const binding = validateRepositoryBinding(repositoryBinding, normalizedRepo, assertClock(clock));

    return store.transaction(async (tx) => {
      if (typeof tx.lock === 'function') await tx.lock(id);

      const existing = await tx.get(id);
      if (existing) {
        const sameRequest =
          existing.customerId === customer &&
          existing.customerEmail === email &&
          existing.plan === config.plan &&
          existing.repoUrl === normalizedRepo &&
          JSON.stringify(existing.repositoryBinding) === JSON.stringify(binding) &&
          JSON.stringify(existing.addOnIds || []) === JSON.stringify(normalizedAddOnIds);

        if (!sameRequest) {
          fail('FULFILLMENT_ACTIVATION_CONFLICT', 'activationId is already bound to different customer, plan or repository data.');
        }

        return Object.freeze({
          status: 'duplicate',
          activation: existing,
          checkoutMetadata: clone(existing.checkoutMetadata)
        });
      }

      const licenseId = 'lic_' + id;
      let created;
      try {
        created = await authority.createLicense({
          licenseId,
          customerId: customer,
          plan: config.plan,
          repoUrl: normalizedRepo,
          addOnIds: normalizedAddOnIds
        });
      } catch (error) {
        if (error?.code !== 'LICENSE_ALREADY_EXISTS') throw error;
        created = await authority.getLicense(licenseId);
        const existingMatches =
          created &&
          created.customerId === customer &&
          created.plan === config.plan &&
          created.repoUrl === normalizedRepo &&
          JSON.stringify(created.features) === JSON.stringify(config.features) &&
          JSON.stringify(created.addOnIds || []) === JSON.stringify(normalizedAddOnIds) &&
          ['pending', 'active'].includes(created.state);
        if (!existingMatches || created.state !== 'pending') {
          fail(
            'FULFILLMENT_AUTHORITY_CONFLICT',
            'A deterministic Authority license id already exists with incompatible state or binding.',
            {licenseId}
          );
        }
      }

      const now = assertClock(clock);
      const checkoutMetadata = {
        witness_activation_id: id,
        witness_license_id: licenseId,
        witness_customer_id: customer,
        witness_repository: normalizedRepo,
        witness_plan: config.plan
      };
      if (normalizedAddOnIds.length) checkoutMetadata.witness_addon_ids = JSON.stringify(normalizedAddOnIds);

      const record = {
        schema: LICENSE_FULFILLMENT_CONTRACT,
        recordSchema: 'witness-license-fulfillment-record.v1',
        activationId: id,
        licenseId,
        customerId: customer,
        customerEmail: email,
        plan: config.plan,
        repoUrl: normalizedRepo,
        repositoryBinding: binding,
        addOnIds: normalizedAddOnIds,
        status: 'prepared',
        paymentHistory: [],
        latestPayment: null,
        license: null,
        delivery: null,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        checkoutMetadata
      };

      await tx.put(record);
      return Object.freeze({
        status: 'prepared',
        activation: clone(record),
        checkoutMetadata: clone(record.checkoutMetadata)
      });
    });
  }

  async function fulfillPayment({activationId, payment} = {}) {
    const id = assertActivationId(activationId);

    return store.transaction(async (tx) => {
      if (typeof tx.lock === 'function') await tx.lock(id);

      const record = await tx.get(id);
      if (!record) fail('FULFILLMENT_ACTIVATION_NOT_FOUND', 'No prepared activation exists for "' + id + '".');

      const now = assertClock(clock);
      const checkedPayment = await validatePayment(record, payment, now, variantResolver);
      if (record.providerAccount) {
        assertBoundProviderAccount(record, {
          provider: checkedPayment.provider,
          customerId: checkedPayment.providerCustomerId,
          subscriptionId: checkedPayment.subscriptionId
        });
      }

      const prior = record.paymentHistory.find((entry) => entry.eventId === checkedPayment.eventId);
      if (prior) {
        if (prior.eventHash !== checkedPayment.eventHash) {
          fail('FULFILLMENT_IDEMPOTENCY_CONFLICT', 'Payment event id was reused with different authenticated content.');
        }

        return Object.freeze({
          status: 'duplicate',
          activation: clone(record),
          license: clone(record.license),
          delivery: clone(record.delivery)
        });
      }

      if (record.status === 'cancelled') {
        fail('FULFILLMENT_ACTIVATION_CANCELLED', 'Cancelled activations cannot be fulfilled again.');
      }

      // After a full refund nothing renews automatically; the owner decides, and can issue a license by manual override.
      if (checkedPayment.billingReason === 'renewal' && record.renewal?.blocked === true) {
        fail('FULFILLMENT_RENEWAL_AFTER_REFUND', 'This activation was refunded, so its renewal is not automatic. The owner decides whether to issue a license by manual override.');
      }

      if (checkedPayment.billingReason === 'initial' && record.paymentHistory.length > 0) {
        fail('FULFILLMENT_INITIAL_PAYMENT_ALREADY_PROCESSED', 'An activation may have only one initial payment.');
      }

      if (checkedPayment.billingReason === 'renewal' && record.paymentHistory.length === 0) {
        fail('FULFILLMENT_RENEWAL_BEFORE_INITIAL', 'A renewal cannot be processed before the initial payment.');
      }

      if (checkedPayment.billingReason === 'initial' && record.status !== 'prepared') {
        fail('FULFILLMENT_INITIAL_STATE_INVALID', 'Initial payment requires a prepared activation.');
      }

      if (checkedPayment.billingReason === 'renewal' && !['fulfilled', 'delivered'].includes(record.status)) {
        fail('FULFILLMENT_RENEWAL_STATE_INVALID', 'Renewal requires an already fulfilled activation.');
      }

      const authorityEvent = checkedPayment.billingReason === 'initial'
        ? 'payment-succeeded'
        : 'renew';

      const operationKey =
        'fulfillment:' + id + ':payment:' + checkedPayment.provider + ':' + checkedPayment.eventId;

      const authorityResult = await authority.applyEventAndIssueLease(
        record.licenseId,
        authorityEvent,
        {
          operationKey,
          metadata: {
            billingProvider: checkedPayment.provider,
            billingEventId: checkedPayment.eventId,
            billingEventHash: checkedPayment.eventHash,
            idempotencyKey: operationKey,
            activationId: id
          }
        }
      );

      const license = await authority.issueLicenseForLease(record.licenseId, authorityResult.lease, {
        expiresAt: checkedPayment.entitlementExpiresAt,
        extensions: {
          billing: {
            provider: checkedPayment.provider,
            eventId: checkedPayment.eventId,
            eventHash: checkedPayment.eventHash,
            billingReason: checkedPayment.billingReason,
            subscriptionId: checkedPayment.subscriptionId,
            variantId: checkedPayment.variantId
          },
          fulfillment: {
            activationId: id
          },
          commercial: {
            addOns: addOnPayload(record.addOnIds || [])
          }
        }
      });

      const updated = {
        ...record,
        status: 'fulfilled',
        paymentHistory: [
          ...record.paymentHistory,
          {
            provider: checkedPayment.provider,
            eventId: checkedPayment.eventId,
            eventHash: checkedPayment.eventHash,
            billingReason: checkedPayment.billingReason,
            occurredAt: now.toISOString()
          }
        ],
        latestPayment: checkedPayment,
        license,
        delivery: {
          schema: LICENSE_DELIVERY_CONTRACT,
          deliveryId: 'witness-license:' + id + ':' + checkedPayment.eventId,
          status: 'pending',
          attempts: 0
        },
        updatedAt: now.toISOString()
      };

      await tx.put(updated);

      return Object.freeze({
        status: 'processed',
        activation: clone(updated),
        license: clone(license),
        lease: clone(authorityResult.lease)
      });
    });
  }

  async function deliverLicense({activationId} = {}) {
    const id = assertActivationId(activationId);

    if (!deliveryProvider) {
      fail('FULFILLMENT_DELIVERY_PROVIDER_REQUIRED', 'No live license delivery provider is configured.');
    }

    assertLicenseDeliveryBoundary(deliveryProvider);

    let message;
    let attempt;

    const claim = await store.transaction(async (tx) => {
      if (typeof tx.lock === 'function') await tx.lock(id);

      const current = await tx.get(id);
      if (!current) {
        fail('FULFILLMENT_ACTIVATION_NOT_FOUND', 'No prepared activation exists for "' + id + '".');
      }

      if (current.status === 'cancelled') {
        fail('FULFILLMENT_DELIVERY_CANCELLED', 'Cancelled activations cannot deliver a license.');
      }

      if (!current.license || !current.latestPayment) {
        fail('FULFILLMENT_LICENSE_NOT_READY', 'A signed WITNESS license must exist before delivery.');
      }

      if (current.delivery?.status === 'delivered') {
        return Object.freeze({
          status: 'duplicate',
          activation: clone(current),
          delivery: clone(current.delivery)
        });
      }

      const now = assertClock(clock);
      if (current.delivery?.status === 'sending') {
        const sendingAt = current.delivery.sendingAt;
        if (typeof sendingAt !== 'string' || !Number.isFinite(Date.parse(sendingAt))) {
          fail(
            'FULFILLMENT_DELIVERY_STATE_INVALID',
            'An in-flight delivery record must contain a valid sendingAt timestamp.'
          );
        }

        const sendingAge = now.getTime() - Date.parse(sendingAt);
        if (sendingAge < 0 || sendingAge < deliverySendingStaleMs) {
          fail(
            'FULFILLMENT_DELIVERY_IN_FLIGHT',
            'A license delivery attempt is already in flight; wait for it to settle before starting another attempt.',
            {
              deliveryId: current.delivery.deliveryId,
              retryAfterMs: Math.max(0, deliverySendingStaleMs - Math.max(0, sendingAge))
            }
          );
        }
      }

      message = buildDeliveryMessage(current);
      const priorAttempts = Number.isSafeInteger(current.delivery?.attempts)
        ? current.delivery.attempts
        : 0;
      attempt = priorAttempts + 1;

      const sending = {
        ...current,
        delivery: {
          ...(current.delivery || {}),
          schema: LICENSE_DELIVERY_CONTRACT,
          deliveryId: message.deliveryId,
          status: 'sending',
          attempts: attempt,
          sendingAt: assertClock(clock).toISOString()
        },
        updatedAt: now.toISOString()
      };

      await tx.put(sending);
      return Object.freeze({status: 'claimed', activation: clone(sending), delivery: clone(sending.delivery)});
    });

    if (claim.status === 'duplicate') return claim;

    let result;
    try {
      result = await deliveryProvider.send(message);
      if (!result || !['sent', 'accepted', 'duplicate'].includes(String(result.status || '').toLowerCase())) {
        fail(
          'FULFILLMENT_DELIVERY_NOT_ACCEPTED',
          'Delivery provider did not return an accepted delivery status.'
        );
      }
    } catch (error) {
      await store.transaction(async (tx) => {
        if (typeof tx.lock === 'function') await tx.lock(id);

        const current = await tx.get(id);
        if (!current || current.status === 'cancelled' || current.delivery?.deliveryId !== message.deliveryId) {
          return;
        }

        await tx.put({
          ...current,
          delivery: {
            ...(current.delivery || {}),
            status: 'failed',
            attempts: attempt,
            lastError: String(error?.message || error).slice(0, 500)
          },
          updatedAt: assertClock(clock).toISOString()
        });
      });
      throw error;
    }

    const deliveredAt = assertClock(clock);
    const delivered = await store.transaction(async (tx) => {
      if (typeof tx.lock === 'function') await tx.lock(id);

      const current = await tx.get(id);
      if (!current) {
        fail('FULFILLMENT_ACTIVATION_NOT_FOUND', 'Fulfillment record disappeared during delivery.');
      }

      if (current.delivery?.deliveryId !== message.deliveryId) {
        fail(
          'FULFILLMENT_DELIVERY_SUPERSEDED',
          'The delivery attempt was superseded by a newer license delivery state.'
        );
      }

      if (current.status === 'cancelled') {
        fail('FULFILLMENT_DELIVERY_CANCELLED', 'Activation was cancelled during delivery.');
      }

      const updated = {
        ...current,
        status: 'delivered',
        delivery: {
          ...(current.delivery || {}),
          schema: LICENSE_DELIVERY_CONTRACT,
          deliveryId: message.deliveryId,
          status: 'delivered',
          attempts: attempt,
          messageId: result?.messageId || null,
          deliveredAt: deliveredAt.toISOString()
        },
        updatedAt: deliveredAt.toISOString()
      };

      await tx.put(updated);
      return updated;
    });

    return Object.freeze({
      status: 'processed',
      activation: clone(delivered),
      delivery: clone(delivered.delivery)
    });
  }

  async function fulfillAndDeliverPayment({activationId, payment} = {}) {
    const fulfillment = await fulfillPayment({activationId, payment});
    const delivery = await deliverLicense({activationId});
    return Object.freeze({
      status: delivery.status,
      activation: delivery.activation,
      delivery: delivery.delivery,
      license: fulfillment.license,
      lease: fulfillment.lease,
      fulfillmentStatus: fulfillment.status
    });
  }

  async function cancelActivation({
    activationId,
    provider = 'unknown',
    reason = 'subscription-cancelled'
  } = {}) {
    const id = assertActivationId(activationId);
    const providerName = assertString(provider, 'provider', 128);
    const cancellationReason = assertString(reason, 'reason', 128);

    return store.transaction(async (tx) => {
      if (typeof tx.lock === 'function') await tx.lock(id);

      const record = await tx.get(id);
      if (!record) {
        fail('FULFILLMENT_ACTIVATION_NOT_FOUND', 'No prepared activation exists for "' + id + '".');
      }

      if (record.status === 'cancelled') {
        return Object.freeze({status: 'duplicate', activation: clone(record)});
      }

      if (record.delivery?.status === 'sending') {
        fail(
          'FULFILLMENT_CANCELLATION_DURING_DELIVERY',
          'Cancellation cannot finalize while license delivery is in flight; retry cancellation after the delivery attempt settles.'
        );
      }

      const authorityRecord = await authority.getLicense(record.licenseId);
      if (!authorityRecord) {
        fail('FULFILLMENT_LICENSE_NOT_FOUND', 'Authority license does not exist for the fulfillment record.');
      }

      if (!['pending', 'active'].includes(authorityRecord.state)) {
        fail('FULFILLMENT_CANCEL_STATE_INVALID', 'Only pending or active Authority records can be cancelled.', {
          state: authorityRecord.state
        });
      }

      const updatedAuthority = await authority.applyEvent(record.licenseId, 'cancel', {
        metadata: {
          billingProvider: providerName,
          reason: cancellationReason,
          activationId: id
        }
      });

      const updatedAt = assertClock(clock);
      const updated = {
        ...record,
        status: 'cancelled',
        updatedAt: updatedAt.toISOString(),
        cancellation: {
          reason: cancellationReason,
          provider: providerName,
          authorityState: updatedAuthority.state,
          cancelledAt: updatedAt.toISOString()
        }
      };

      await tx.put(updated);
      return Object.freeze({status: 'processed', activation: clone(updated)});
    });
  }

  // Binds the provider's customer and subscription ids to an activation on its first authenticated provider event.
  // Idempotent for the same pair; refuses a different pair, or a subscription already bound to another activation.
  async function bindProviderAccount({activationId, providerAccount} = {}) {
    const id = assertActivationId(activationId);
    const account = normalizeProviderAccount(providerAccount);
    if (typeof store.findByProviderSubscription !== 'function') {
      fail('FULFILLMENT_STORE_LOOKUP_UNSUPPORTED', 'The fulfillment store cannot look up activations by provider subscription.');
    }

    return store.transaction(async (tx) => {
      if (typeof tx.lock === 'function') {
        await tx.lock(id);
        await tx.lock(providerSubscriptionLockKey(account.provider, account.subscriptionId));
      }

      const record = await tx.get(id);
      if (!record) fail('FULFILLMENT_ACTIVATION_NOT_FOUND', 'No prepared activation exists for "' + id + '".');

      if (record.providerAccount) {
        assertBoundProviderAccount(record, account);
        return Object.freeze({status: 'duplicate', providerAccount: clone(record.providerAccount)});
      }

      const lookup = typeof tx.findByProviderSubscription === 'function' ? tx.findByProviderSubscription : store.findByProviderSubscription;
      const other = await lookup({provider: account.provider, subscriptionId: account.subscriptionId});
      if (other && other.activationId !== id) {
        fail('FULFILLMENT_PROVIDER_SUBSCRIPTION_CONFLICT', 'The provider subscription is already bound to another activation.', {
          activationId: id,
          provider: account.provider
        });
      }

      const now = assertClock(clock);
      const updated = {
        ...record,
        providerAccount: {...account, boundAt: now.toISOString()},
        updatedAt: now.toISOString()
      };
      await tx.put(updated);
      return Object.freeze({status: 'bound', providerAccount: clone(updated.providerAccount)});
    });
  }

  // Later provider events (renewals, failures, expiry) may carry no checkout data; they resolve through the binding.
  async function findActivationByProviderSubscription({provider, subscriptionId} = {}) {
    const providerName = assertString(provider, 'provider', 128);
    const subscription = assertString(String(subscriptionId ?? ''), 'subscriptionId', 128);
    if (typeof store.findByProviderSubscription !== 'function') {
      fail('FULFILLMENT_STORE_LOOKUP_UNSUPPORTED', 'The fulfillment store cannot look up activations by provider subscription.');
    }
    const record = await store.findByProviderSubscription({provider: providerName, subscriptionId: subscription});
    if (!record) return null;
    return Object.freeze({
      activationId: record.activationId,
      licenseId: record.licenseId,
      providerAccount: clone(record.providerAccount)
    });
  }

  // Owner decision O2 (2026-10-31): a refund is recorded, and a full refund stops automatic renewal. A partial refund
  // is recorded only. Neither withdraws the license already delivered, which is an offline file valid until its
  // expiresAt; nothing here can revoke it.
  async function recordRefund({activationId, refund} = {}) {
    const id = assertActivationId(activationId);
    const checked = validateRefund(refund);

    return store.transaction(async (tx) => {
      if (typeof tx.lock === 'function') await tx.lock(id);

      const record = await tx.get(id);
      if (!record) fail('FULFILLMENT_ACTIVATION_NOT_FOUND', 'No prepared activation exists for "' + id + '".');

      const prior = (record.refunds || []).find((entry) => entry.eventKey === checked.eventKey);
      if (prior) {
        if (prior.eventHash !== checked.eventHash) {
          fail('FULFILLMENT_IDEMPOTENCY_CONFLICT', 'Refund event was reused with different authenticated content.');
        }
        const authorityRecord = await authority.getLicense(record.licenseId);
        return Object.freeze({status: 'duplicate', activation: clone(record), authorityState: authorityRecord?.state || null});
      }

      // Lemon may deliver a refund before the payment it refunds; refused until the payment is recorded, then retried.
      if (!Array.isArray(record.paymentHistory) || record.paymentHistory.length === 0) {
        fail('FULFILLMENT_REFUND_BEFORE_PAYMENT', 'A refund cannot be recorded before the payment it refunds.');
      }

      if (record.providerAccount) {
        const bound = record.providerAccount;
        if (bound.provider !== checked.provider ||
            bound.customerId !== checked.providerCustomerId ||
            (checked.subscriptionId !== null && bound.subscriptionId !== checked.subscriptionId)) {
          fail('FULFILLMENT_PROVIDER_ACCOUNT_MISMATCH', 'The refund names a provider customer or subscription other than the one bound to this activation.', {
            activationId: id,
            provider: checked.provider
          });
        }
      }

      const authorityRecord = await authority.getLicense(record.licenseId);
      if (!authorityRecord) fail('FULFILLMENT_LICENSE_NOT_FOUND', 'Authority license does not exist for the fulfillment record.');

      const now = assertClock(clock);
      const entry = {...checked, recordedAt: now.toISOString()};
      const blocks = checked.status === 'refunded' && record.renewal?.blocked !== true;
      const updated = {
        ...record,
        refunds: [...(record.refunds || []), entry],
        ...(blocks ? {renewal: {blocked: true, reason: 'refund', since: now.toISOString(), eventKey: checked.eventKey}} : {}),
        updatedAt: now.toISOString()
      };
      await tx.put(updated);
      return Object.freeze({status: 'processed', activation: clone(updated), authorityState: authorityRecord.state});
    });
  }

  return Object.freeze({
    // True when this service can send a license email (a delivery provider is configured).
    deliveryConfigured: Boolean(deliveryProvider),
    prepareActivation,
    fulfillPayment,
    fulfillAndDeliverPayment,
    deliverLicense,
    cancelActivation,
    bindProviderAccount,
    findActivationByProviderSubscription,
    recordRefund
  });
}
