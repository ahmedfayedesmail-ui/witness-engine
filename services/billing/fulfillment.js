import crypto from 'node:crypto';
import { COMMERCIAL_CURRENCY, COMMERCIAL_PLANS, COMMERCIAL_ADDONS } from '../../src/commercial-config.js';
import { normalizeRepositoryUrl } from '../../src/license.js';
import { LicenseAuthorityError } from '../../src/license-authority.js';
import { buildCustomerLicenseMessage } from '../../src/license-delivery.js';

export const LICENSE_FULFILLMENT_CONTRACT = 'witness-billing-fulfillment.v1';
export const REPOSITORY_BINDING_SCHEMA = 'witness-repository-binding.v1';
export const LICENSE_DELIVERY_CONTRACT = 'witness-license-delivery.v1';
export const CHECKOUT_INITIATION_CONTRACT = 'witness-checkout-initiation.v1';

const STATES = new Set(['prepared', 'fulfilled', 'delivered', 'cancelled']);
const BILLING_REASONS = new Set(['initial', 'renewal']);
export const DEFAULT_DELIVERY_SENDING_STALE_MS = 60_000;
export const DEFAULT_CHECKOUT_CREATING_STALE_MS = 60_000;
const MAX_DELIVERY_SENDING_STALE_MS = 300_000;
const MAX_CHECKOUT_CREATING_STALE_MS = 300_000;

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
  if (!plan || !COMMERCIAL_PLANS[plan]) {
    fail('FULFILLMENT_PLAN_UNSUPPORTED', 'Unsupported WITNESS commercial plan: ' + String(plan));
  }
  return COMMERCIAL_PLANS[plan];
}

function normalizeAddOnIds(value, plan) {
  const ids = value === undefined || value === null ? [] : value;
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !id.trim() || !COMMERCIAL_ADDONS[id.trim()])) {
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
  const config = COMMERCIAL_PLANS[plan];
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
    subscriptionId: payment.subscriptionId ? assertString(payment.subscriptionId, 'payment.subscriptionId', 256) : null
  });
}

export function createMemoryLicenseFulfillmentStore() {
  const records = new Map();
  let transactionTail = Promise.resolve();

  const api = {
    async get(activationId) {
      return records.has(activationId) ? clone(records.get(activationId)) : null;
    },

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
      'License delivery provider must implement send({deliveryId,to,subject,text,html,license,activationId,attachments}).'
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
      if (message.html !== undefined && message.html !== null) assertString(message.html, 'html', 200000);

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
        html: message.html || null,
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
  const customerMessage = buildCustomerLicenseMessage({
    license: record.license,
    customerEmail: record.customerEmail
  });

  return Object.freeze({
    deliveryId,
    activationId: record.activationId,
    to: customerMessage.to,
    subject: customerMessage.subject,
    text: customerMessage.text,
    html: customerMessage.html,
    license: clone(record.license),
    attachments: Object.freeze([customerMessage.attachment])
  });
}

export function createLicenseFulfillmentService({
  authority,
  store = createMemoryLicenseFulfillmentStore(),
  deliveryProvider = null,
  variantResolver = null,
  clock = () => new Date(),
  deliverySendingStaleMs = DEFAULT_DELIVERY_SENDING_STALE_MS,
  checkoutCreatingStaleMs = DEFAULT_CHECKOUT_CREATING_STALE_MS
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

  if (!Number.isSafeInteger(checkoutCreatingStaleMs) ||
      checkoutCreatingStaleMs < 1_000 ||
      checkoutCreatingStaleMs > MAX_CHECKOUT_CREATING_STALE_MS) {
    fail(
      'FULFILLMENT_CHECKOUT_STALE_TIMEOUT_INVALID',
      'checkoutCreatingStaleMs must be between 1000 and ' + MAX_CHECKOUT_CREATING_STALE_MS + ' milliseconds.'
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
          repoUrl: normalizedRepo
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


  async function beginCheckout({activationId, requestFingerprint} = {}) {
    const id = assertActivationId(activationId);
    const fingerprint = assertString(requestFingerprint, 'requestFingerprint', 128);

    return store.transaction(async (tx) => {
      if (typeof tx.lock === 'function') await tx.lock(id);

      const current = await tx.get(id);
      if (!current) {
        fail('FULFILLMENT_ACTIVATION_NOT_FOUND', 'No prepared activation exists for "' + id + '".');
      }

      if (current.status === 'cancelled') {
        fail('FULFILLMENT_CHECKOUT_CANCELLED', 'Cancelled activations cannot create checkout.');
      }

      if (current.status !== 'prepared') {
        fail(
          'FULFILLMENT_CHECKOUT_STATE_INVALID',
          'Checkout initiation requires a prepared activation.',
          {status: current.status}
        );
      }

      const checkout = current.checkout || null;
      if (checkout?.status === 'created') {
        if (checkout.requestFingerprint !== fingerprint) {
          fail(
            'FULFILLMENT_CHECKOUT_CONFLICT',
            'The activation already has a checkout bound to different request data.'
          );
        }
        return Object.freeze({
          status: 'duplicate',
          activation: clone(current),
          checkout: clone(checkout)
        });
      }

      if (checkout?.status === 'creating') {
        if (checkout.requestFingerprint !== fingerprint) {
          fail(
            'FULFILLMENT_CHECKOUT_CONFLICT',
            'An in-flight checkout is bound to different request data.'
          );
        }

        const startedAt = checkout.startedAt;
        if (typeof startedAt !== 'string' || !Number.isFinite(Date.parse(startedAt))) {
          fail(
            'FULFILLMENT_CHECKOUT_STATE_INVALID',
            'An in-flight checkout must contain a valid startedAt timestamp.'
          );
        }

        const now = assertClock(clock);
        const creatingAge = now.getTime() - Date.parse(startedAt);
        if (creatingAge < 0 || creatingAge < checkoutCreatingStaleMs) {
          fail(
            'FULFILLMENT_CHECKOUT_IN_FLIGHT',
            'A checkout creation attempt is already in flight; wait for it to settle before retrying.',
            {
              retryAfterMs: Math.max(
                0,
                checkoutCreatingStaleMs - Math.max(0, creatingAge)
              )
            }
          );
        }
      } else if (checkout && !['failed', undefined].includes(checkout.status)) {
        fail(
          'FULFILLMENT_CHECKOUT_STATE_INVALID',
          'Checkout record has an unsupported state.'
        );
      } else if (checkout?.status === 'failed' && checkout.requestFingerprint !== fingerprint) {
        fail(
          'FULFILLMENT_CHECKOUT_CONFLICT',
          'The activation has a failed checkout attempt bound to different request data.'
        );
      }

      const now = assertClock(clock);
      const attempts = Number.isSafeInteger(checkout?.attempts)
        ? checkout.attempts + 1
        : 1;
      const updated = {
        ...current,
        checkout: {
          schema: CHECKOUT_INITIATION_CONTRACT,
          requestFingerprint: fingerprint,
          status: 'creating',
          attempts,
          startedAt: now.toISOString()
        },
        updatedAt: now.toISOString()
      };

      await tx.put(updated);
      return Object.freeze({
        status: 'claimed',
        activation: clone(updated),
        checkout: clone(updated.checkout)
      });
    });
  }

  async function completeCheckout({activationId, requestFingerprint, checkout} = {}) {
    const id = assertActivationId(activationId);
    const fingerprint = assertString(requestFingerprint, 'requestFingerprint', 128);
    if (!checkout || typeof checkout !== 'object' || Array.isArray(checkout)) {
      fail('FULFILLMENT_CHECKOUT_RESULT_INVALID', 'Checkout provider result must be an object.');
    }
    if (checkout.status !== 'created') {
      fail('FULFILLMENT_CHECKOUT_RESULT_INVALID', 'Checkout provider result must have status created.');
    }
    const checkoutId = assertString(String(checkout.checkoutId ?? ''), 'checkoutId', 256);
    const checkoutUrl = assertString(checkout.checkoutUrl, 'checkoutUrl', 4096);

    return store.transaction(async (tx) => {
      if (typeof tx.lock === 'function') await tx.lock(id);

      const current = await tx.get(id);
      if (!current) {
        fail('FULFILLMENT_ACTIVATION_NOT_FOUND', 'No prepared activation exists for "' + id + '".');
      }

      const currentCheckout = current.checkout;
      if (currentCheckout?.status === 'created') {
        if (currentCheckout.requestFingerprint !== fingerprint ||
            currentCheckout.checkoutId !== checkoutId) {
          fail(
            'FULFILLMENT_CHECKOUT_CONFLICT',
            'The activation is already bound to a different checkout result.'
          );
        }
        return Object.freeze({
          status: 'duplicate',
          activation: clone(current),
          checkout: clone(currentCheckout)
        });
      }

      if (currentCheckout?.status !== 'creating' ||
          currentCheckout.requestFingerprint !== fingerprint) {
        fail(
          'FULFILLMENT_CHECKOUT_STATE_INVALID',
          'The checkout claim is no longer active for this request.'
        );
      }

      const now = assertClock(clock);
      const updated = {
        ...current,
        checkout: {
          ...currentCheckout,
          schema: CHECKOUT_INITIATION_CONTRACT,
          status: 'created',
          checkoutId,
          checkoutUrl,
          completedAt: now.toISOString()
        },
        updatedAt: now.toISOString()
      };

      await tx.put(updated);
      return Object.freeze({
        status: 'processed',
        activation: clone(updated),
        checkout: clone(updated.checkout)
      });
    });
  }

  async function failCheckout({activationId, requestFingerprint, error} = {}) {
    const id = assertActivationId(activationId);
    const fingerprint = assertString(requestFingerprint, 'requestFingerprint', 128);
    const lastError = String(error?.message || error || 'checkout provider failure').slice(0, 500);

    return store.transaction(async (tx) => {
      if (typeof tx.lock === 'function') await tx.lock(id);

      const current = await tx.get(id);
      if (!current) return Object.freeze({status: 'missing', activation: null, checkout: null});

      const currentCheckout = current.checkout;
      if (currentCheckout?.status === 'created') {
        return Object.freeze({
          status: 'duplicate',
          activation: clone(current),
          checkout: clone(currentCheckout)
        });
      }

      if (currentCheckout?.status !== 'creating' ||
          currentCheckout.requestFingerprint !== fingerprint) {
        return Object.freeze({
          status: 'superseded',
          activation: clone(current),
          checkout: clone(currentCheckout || null)
        });
      }

      const now = assertClock(clock);
      const updated = {
        ...current,
        checkout: {
          ...currentCheckout,
          schema: CHECKOUT_INITIATION_CONTRACT,
          status: 'failed',
          lastError
        },
        updatedAt: now.toISOString()
      };
      await tx.put(updated);
      return Object.freeze({
        status: 'failed',
        activation: clone(updated),
        checkout: clone(updated.checkout)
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

  async function revokeActivation({
    activationId,
    provider = 'unknown',
    reason = 'refund-full'
  } = {}) {
    const id = assertActivationId(activationId);
    const providerName = assertString(provider, 'provider', 128);
    const revocationReason = assertString(reason, 'reason', 128);

    return store.transaction(async (tx) => {
      if (typeof tx.lock === 'function') await tx.lock(id);

      const record = await tx.get(id);
      if (!record) {
        fail('FULFILLMENT_ACTIVATION_NOT_FOUND', 'No prepared activation exists for "' + id + '".');
      }

      const authorityRecord = await authority.getLicense(record.licenseId);
      if (!authorityRecord) {
        fail('FULFILLMENT_LICENSE_NOT_FOUND', 'Authority license does not exist for the fulfillment record.');
      }

      if (['expired', 'revoked'].includes(authorityRecord.state)) {
        if (authorityRecord.state === 'revoked' && record.revocation?.reason === revocationReason) {
          return Object.freeze({status: 'duplicate', activation: clone(record)});
        }
        fail('FULFILLMENT_REVOKE_STATE_INVALID', 'Refund revocation cannot change a terminal Authority record.', {
          state: authorityRecord.state
        });
      }

      const updatedAuthority = await authority.applyEvent(record.licenseId, 'revoke', {
        metadata: {
          billingProvider: providerName,
          reason: revocationReason,
          activationId: id
        }
      });

      const updatedAt = assertClock(clock);
      const updated = {
        ...record,
        status: 'cancelled',
        updatedAt: updatedAt.toISOString(),
        revocation: {
          reason: revocationReason,
          provider: providerName,
          authorityState: updatedAuthority.state,
          revokedAt: updatedAt.toISOString()
        }
      };

      await tx.put(updated);
      return Object.freeze({status: 'processed', activation: clone(updated)});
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

  return Object.freeze({
    prepareActivation,
    beginCheckout,
    completeCheckout,
    failCheckout,
    fulfillPayment,
    fulfillAndDeliverPayment,
    deliverLicense,
    cancelActivation,
    revokeActivation
  });
}
