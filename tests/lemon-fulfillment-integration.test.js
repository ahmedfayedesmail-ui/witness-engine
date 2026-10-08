import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  calculateLemonSqueezySignature,
  createLemonSqueezyBillingAdapter,
  createLemonSqueezySubscriptionResolver
} from '../services/billing/lemon-squeezy-adapter.js';
import {createMemoryBillingIdempotencyStore} from '../services/billing/idempotency-store.js';
import {createLicenseFulfillmentService, createMemoryLicenseDeliverySink, createMemoryLicenseFulfillmentStore} from '../services/billing/fulfillment.js';
import {LicenseAuthority, createMemoryAuthorityStore} from '../services/license-authority/core.js';
import {verifyLicense} from '../src/license.js';

const NOW = new Date('2026-10-04T12:00:00.000Z');
const SECRET = 'test-lemon-webhook-secret';
const REPOSITORY = 'https://github.com/example/customer-repo';
const ENV = Object.freeze({
  WITNESS_LEMONSQUEEZY_STORE_ID: '1',
  WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID: '101',
  WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID: '202'
});

function clock() {
  return new Date(NOW);
}

function createAuthority() {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const authority = new LicenseAuthority({
    store: createMemoryAuthorityStore(),
    keyProvider: {
      async getSigner() {
        return {
          kid: 'lemon-integration-test',
          async sign(bytes) {
            return crypto.sign(null, bytes, privateKey).toString('base64url');
          }
        };
      }
    },
    clock,
    leaseTtlSeconds: 600
  });
  return {authority, publicKey};
}

function subscriptionResponse({
  id = '7001',
  customerId = '5001',
  variantId = 101,
  renewsAt = '2026-11-04T12:00:00.000Z'
} = {}) {
  return {
    data: {
      type: 'subscriptions',
      id,
      attributes: {
        store_id: 1,
        customer_id: Number(customerId),
        variant_id: variantId,
        status: 'active',
        renews_at: renewsAt,
        test_mode: false
      }
    }
  };
}

function invoicePayload({
  invoiceId,
  billingReason,
  total = 49900,
  activationId = 'activation_001',
  customerId = '5001',
  repository = REPOSITORY,
  subscriptionId = '7001'
}) {
  return {
    meta: {
      event_name: 'subscription_payment_success',
      custom_data: {
        witness_activation_id: activationId,
        witness_license_id: 'lic_' + activationId,
        witness_customer_id: customerId,
        witness_repository: repository,
        witness_plan: 'pro'
      }
    },
    data: {
      type: 'subscription-invoices',
      id: invoiceId,
      attributes: {
        store_id: 1,
        customer_id: Number(customerId),
        subscription_id: Number(subscriptionId),
        billing_reason: billingReason,
        currency: 'USD',
        status: 'paid',
        total,
        created_at: NOW.toISOString(),
        updated_at: NOW.toISOString(),
        test_mode: false
      }
    }
  };
}

function signed(payload, eventName = 'subscription_payment_success') {
  const body = Buffer.from(JSON.stringify(payload));
  return {
    body,
    signature: calculateLemonSqueezySignature(body, SECRET),
    eventName
  };
}

async function setup() {
  const {authority, publicKey} = createAuthority();
  const fulfillmentStore = createMemoryLicenseFulfillmentStore();
  const deliverySink = createMemoryLicenseDeliverySink();
  const fulfillment = createLicenseFulfillmentService({
    authority,
    store: fulfillmentStore,
    deliveryProvider: deliverySink,
    variantResolver: async ({provider, plan}) => {
      assert.equal(provider, 'lemon-squeezy');
      assert.equal(plan, 'pro');
      return '101';
    },
    clock
  });

  await fulfillment.prepareActivation({
    activationId: 'activation_001',
    customerId: '5001',
    customerEmail: 'customer@example.com',
    plan: 'pro',
    repoUrl: REPOSITORY,
    repositoryBinding: {
      schema: 'witness-repository-binding.v1',
      status: 'verified',
      repoUrl: REPOSITORY,
      method: 'test-proof',
      proofId: 'repo-proof-001',
      verifiedAt: '2026-10-04T11:59:00.000Z'
    }
  });

  const responses = new Map();
  responses.set('7001', subscriptionResponse());
  responses.set('7002', subscriptionResponse({
    id: '7002',
    renewsAt: '2026-12-04T12:00:00.000Z'
  }));

  const resolver = createLemonSqueezySubscriptionResolver({
    apiKey: 'test-api-key',
    fetchImpl: async (url, options) => {
      assert.equal(options.method, 'GET');
      assert.equal(options.headers.Authorization, 'Bearer test-api-key');
      const id = String(url).split('/').pop();
      const payload = responses.get(id);
      return {
        ok: Boolean(payload),
        status: payload ? 200 : 404,
        async json() {
          return payload || {errors: [{detail: 'not found'}]};
        }
      };
    },
    clock
  });

  const adapter = createLemonSqueezyBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority,
    signingSecrets: [SECRET],
    leaseOrchestrator: null,
    fulfillmentService: fulfillment,
    subscriptionResolver: resolver,
    env: ENV
  });

  return {authority, adapter, fulfillmentStore, deliverySink, publicKey};
}

test('live-shaped Lemon payment enriches subscription truth and fulfills the WITNESS license', async () => {
  const {adapter, authority, publicKey, fulfillmentStore} = await setup();
  const request = signed(invoicePayload({
    invoiceId: '8001',
    billingReason: 'initial'
  }));

  const result = await adapter.handleWebhook({rawBody: request.body, signature: request.signature, eventName: request.eventName});

  assert.equal(result.status, 'processed');
  assert.equal(result.authorityEvent, 'payment-succeeded');
  assert.equal(result.authorityState, 'active');
  assert.equal(result.fulfillmentStatus, 'processed');
  assert.ok(result.license?.payload);
  assert.equal(result.lease?.payload.licenseId, 'lic_activation_001');
  assert.equal(result.lease?.payload.generation, 1);

  const record = await fulfillmentStore.get('activation_001');
  assert.equal(record.status, 'delivered');
  assert.equal(record.latestPayment.subscriptionId, '7001');
  assert.equal(record.latestPayment.variantId, '101');
  assert.equal(record.latestPayment.entitlementExpiresAt, '2026-11-04T12:00:00.000Z');

  const verified = verifyLicense(record.license, {
    publicKeys: {'lemon-integration-test': publicKey},
    repoUrl: REPOSITORY,
    requiredFeatures: ['full-scan'],
    expectedPlan: 'pro',
    now: NOW
  });
  assert.equal(verified.valid, true);
  assert.equal((await authority.getLicense('lic_activation_001')).leaseGeneration, 1);
});

test('processed payment replay stays duplicate even if subscription later becomes inactive', async () => {
  const {adapter, authority, publicKey} = await setup();
  let resolverCalls = 0;

  const originalRequest = signed(invoicePayload({
    invoiceId: '8010',
    billingReason: 'initial'
  }));

  // Rebuild a dedicated adapter so the first call observes an active subscription
  // and the replay proves the early idempotency guard does not call the resolver again.
  const fulfillmentStore = createMemoryLicenseFulfillmentStore();
  const deliverySink = createMemoryLicenseDeliverySink();
  const fulfillment = createLicenseFulfillmentService({
    authority,
    store: fulfillmentStore,
    deliveryProvider: deliverySink,
    variantResolver: async () => '101',
    clock
  });

  // The activation already exists only in the setup helper's authority/fulfillment store,
  // so prepare the same deterministic activation in this isolated fulfillment service.
  await fulfillment.prepareActivation({
    activationId: 'activation_001',
    customerId: '5001',
    customerEmail: 'customer@example.com',
    plan: 'pro',
    repoUrl: REPOSITORY,
    repositoryBinding: {
      schema: 'witness-repository-binding.v1',
      status: 'verified',
      repoUrl: REPOSITORY,
      method: 'test-proof',
      proofId: 'repo-proof-001',
      verifiedAt: '2026-10-04T11:59:00.000Z'
    }
  });

  let active = true;
  const resolver = createLemonSqueezySubscriptionResolver({
    apiKey: 'test-api-key',
    fetchImpl: async () => {
      resolverCalls += 1;
      if (!active) {
        return {
          ok: true,
          status: 200,
          async json() {
            return subscriptionResponse({renewsAt: '2026-10-03T12:00:00.000Z'});
          }
        };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return subscriptionResponse();
        }
      };
    },
    clock
  });

  const localAdapter = createLemonSqueezyBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority,
    signingSecrets: [SECRET],
    fulfillmentService: fulfillment,
    subscriptionResolver: resolver,
    env: ENV
  });

  const first = await localAdapter.handleWebhook({
    rawBody: originalRequest.body,
    signature: originalRequest.signature,
    eventName: originalRequest.eventName
  });
  assert.equal(first.status, 'processed');
  assert.equal(first.authorityEvent, 'payment-succeeded');
  assert.equal(first.license?.payload?.licenseId, 'lic_activation_001');
  assert.equal(resolverCalls, 1);

  active = false;

  const replay = await localAdapter.handleWebhook({
    rawBody: originalRequest.body,
    signature: originalRequest.signature,
    eventName: originalRequest.eventName
  });
  assert.equal(replay.status, 'duplicate');
  assert.equal(replay.authorityEvent, 'payment-succeeded');
  assert.equal(replay.licenseId, 'lic_activation_001');
  assert.equal(resolverCalls, 1);
  assert.equal((await authority.getLicense('lic_activation_001')).leaseGeneration, 1);
  void publicKey;
});

test('payment replay does not call fulfillment twice or issue another lease', async () => {
  const {adapter, authority} = await setup();
  const request = signed(invoicePayload({
    invoiceId: '8002',
    billingReason: 'initial'
  }));

  const first = await adapter.handleWebhook({rawBody: request.body, signature: request.signature, eventName: request.eventName});
  const second = await adapter.handleWebhook({rawBody: request.body, signature: request.signature, eventName: request.eventName});

  assert.equal(first.status, 'processed');
  assert.equal(second.status, 'duplicate');
  assert.equal((await authority.getLicense('lic_activation_001')).leaseGeneration, 1);
});

test('subscription variant mismatch is rejected before fulfillment or Authority mutation', async () => {
  const {authority, publicKey} = createAuthority();
  const fulfillmentStore = createMemoryLicenseFulfillmentStore();
  const fulfillment = createLicenseFulfillmentService({
    authority,
    store: fulfillmentStore,
    variantResolver: async () => '101',
    clock
  });

  await fulfillment.prepareActivation({
    activationId: 'activation_001',
    customerId: '5001',
    customerEmail: 'customer@example.com',
    plan: 'pro',
    repoUrl: REPOSITORY,
    repositoryBinding: {
      schema: 'witness-repository-binding.v1',
      status: 'verified',
      repoUrl: REPOSITORY,
      method: 'test-proof',
      proofId: 'repo-proof-001',
      verifiedAt: '2026-10-04T11:59:00.000Z'
    }
  });

  const resolver = createLemonSqueezySubscriptionResolver({
    apiKey: 'test-api-key',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return subscriptionResponse({variantId: 999});
      }
    }),
    clock
  });

  const adapter = createLemonSqueezyBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority,
    signingSecrets: [SECRET],
    fulfillmentService: fulfillment,
    subscriptionResolver: resolver,
    env: ENV
  });

  const request = signed(invoicePayload({
    invoiceId: '8003',
    billingReason: 'initial'
  }));

  await assert.rejects(
    adapter.handleWebhook({rawBody: request.body, signature: request.signature, eventName: request.eventName}),
    error => error.code === 'LEMON_SUBSCRIPTION_VARIANT_MISMATCH'
  );
  assert.equal((await authority.getLicense('lic_activation_001')).state, 'pending');
  assert.equal((await fulfillmentStore.get('activation_001')).status, 'prepared');
  void publicKey;
});

test('activation metadata mismatch is rejected before fulfillment', async () => {
  const {adapter, authority} = await setup();
  const payload = invoicePayload({
    invoiceId: '8004',
    billingReason: 'initial',
    activationId: 'activation_OTHER'
  });
  payload.meta.custom_data.witness_license_id = 'lic_activation_001';
  const request = signed(payload);

  await assert.rejects(
    adapter.handleWebhook({rawBody: request.body, signature: request.signature, eventName: request.eventName}),
    error => error.code === 'LEMON_ACTIVATION_LICENSE_MISMATCH'
  );
  assert.equal((await authority.getLicense('lic_activation_001')).state, 'pending');
});

test('renewal updates the entitlement window through fulfillment', async () => {
  const {adapter, authority, publicKey, fulfillmentStore} = await setup();
  const initial = signed(invoicePayload({
    invoiceId: '8005',
    billingReason: 'initial'
  }));
  await adapter.handleWebhook({rawBody: initial.body, signature: initial.signature, eventName: initial.eventName});

  const renewal = signed(invoicePayload({
    invoiceId: '8006',
    billingReason: 'renewal',
    subscriptionId: '7002'
  }));

  const result = await adapter.handleWebhook({rawBody: renewal.body, signature: renewal.signature, eventName: renewal.eventName});
  assert.equal(result.status, 'processed');
  assert.equal(result.authorityEvent, 'renew');

  const record = await fulfillmentStore.get('activation_001');
  assert.equal(record.status, 'delivered');
  assert.equal(record.latestPayment.billingReason, 'renewal');
  assert.equal(record.latestPayment.subscriptionId, '7002');
  assert.equal(record.latestPayment.entitlementExpiresAt, '2026-12-04T12:00:00.000Z');

  const verified = verifyLicense(record.license, {
    publicKeys: {'lemon-integration-test': publicKey},
    repoUrl: REPOSITORY,
    requiredFeatures: ['full-scan'],
    expectedPlan: 'pro',
    now: NOW
  });
  assert.equal(verified.expiresAt, '2026-12-04T12:00:00.000Z');
  assert.equal((await authority.getLicense('lic_activation_001')).leaseGeneration, 2);
});


test('delivery failure after Authority fulfillment is recoverable by webhook retry without issuing a second lease', async () => {
  const {authority, publicKey} = createAuthority();
  const fulfillmentStore = createMemoryLicenseFulfillmentStore();
  const idempotencyStore = createMemoryBillingIdempotencyStore();

  let deliveryAttempts = 0;
  const flakyDelivery = Object.freeze({
    async send() {
      deliveryAttempts += 1;
      if (deliveryAttempts === 1) {
        throw new Error('synthetic-resend-unavailable');
      }
      return {status:'sent', messageId:'msg_retry_001'};
    }
  });

  const fulfillment = createLicenseFulfillmentService({
    authority,
    store: fulfillmentStore,
    deliveryProvider: flakyDelivery,
    variantResolver: async () => '101',
    clock
  });

  await fulfillment.prepareActivation({
    activationId:'activation_retry',
    customerId:'5001',
    customerEmail:'customer@example.com',
    plan:'pro',
    repoUrl:REPOSITORY,
    repositoryBinding:{
      schema:'witness-repository-binding.v1',
      status:'verified',
      repoUrl:REPOSITORY,
      method:'test-proof',
      proofId:'repo-proof-retry-001',
      verifiedAt:'2026-10-04T11:59:00.000Z'
    }
  });

  const resolver = createLemonSqueezySubscriptionResolver({
    apiKey:'test-api-key',
    fetchImpl:async () => ({
      ok:true,
      status:200,
      async json(){ return subscriptionResponse({id:'7001',renewAt:'2026-11-04T12:00:00.000Z'}); }
    }),
    clock
  });

  const adapter = createLemonSqueezyBillingAdapter({
    idempotencyStore,
    authority,
    signingSecrets:[SECRET],
    fulfillmentService:fulfillment,
    subscriptionResolver:resolver,
    env:ENV
  });

  const request = signed(invoicePayload({
    invoiceId:'8099',
    billingReason:'initial',
    activationId:'activation_retry'
  }));

  await assert.rejects(
    adapter.handleWebhook({rawBody:request.body,signature:request.signature,eventName:request.eventName}),
    /synthetic-resend-unavailable/
  );

  assert.equal((await authority.getLicense('lic_activation_retry')).leaseGeneration,1);
  let record = await fulfillmentStore.get('activation_retry');
  assert.equal(record.status,'fulfilled');
  assert.equal(record.delivery.status,'failed');

  const retry = await adapter.handleWebhook({
    rawBody:request.body,
    signature:request.signature,
    eventName:request.eventName
  });

  assert.equal(retry.status,'processed');
  assert.equal(retry.fulfillmentStatus,'processed');
  assert.equal((await authority.getLicense('lic_activation_retry')).leaseGeneration,1);

  record = await fulfillmentStore.get('activation_retry');
  assert.equal(record.paymentHistory.length,1);
  assert.equal(record.status,'delivered');
  assert.equal(record.delivery.status,'delivered');
  assert.equal(record.delivery.attempts,2);
  assert.equal(deliveryAttempts,2);

  void publicKey;
});
