import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  calculateLemonSqueezySignature,
  createLemonSqueezyBillingAdapter,
  createLemonSqueezySubscriptionResolver
} from '../services/billing/lemon-squeezy-adapter.js';
import {createMemoryBillingIdempotencyStore} from '../services/billing/idempotency-store.js';
import {
  createLicenseFulfillmentService,
  createMemoryLicenseDeliverySink,
  createMemoryLicenseFulfillmentStore
} from '../services/billing/fulfillment.js';
import {createPostgresLicenseFulfillmentStore} from '../services/billing/postgres-fulfillment-store.js';
import {LicenseAuthority, createMemoryAuthorityStore} from '../services/license-authority/core.js';
import {verifyLicense} from '../src/license.js';

// WITNESS creates the activation, and its customer id, before checkout; Lemon Squeezy assigns its own customer and
// subscription ids during checkout. These fixtures keep the two apart, as production does.
const NOW = new Date('2026-10-04T12:00:00.000Z');
const SECRET = 'test-lemon-binding-secret';
const REPOSITORY = 'https://github.com/example/binding-repo';
const ENV = Object.freeze({
  WITNESS_LEMONSQUEEZY_STORE_ID: '1',
  WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID: '101'
});
const WITNESS_CUSTOMER = 'cus_witness_0001';
const LEMON_CUSTOMER = 90001;
const LEMON_SUBSCRIPTION = 70001;
const RENEWS_AT = '2026-11-04T12:00:00.000Z';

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
          kid: 'lemon-binding-test',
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

function binding() {
  return {
    schema: 'witness-repository-binding.v1',
    status: 'verified',
    repoUrl: REPOSITORY,
    method: 'test-proof',
    proofId: 'repo-proof-binding',
    verifiedAt: '2026-10-04T11:59:00.000Z'
  };
}

function lemonSubscription({id = LEMON_SUBSCRIPTION, customerId = LEMON_CUSTOMER, renewsAt = RENEWS_AT} = {}) {
  return {
    data: {
      type: 'subscriptions',
      id: String(id),
      attributes: {store_id: 1, customer_id: customerId, variant_id: 101, status: 'active', renews_at: renewsAt, test_mode: false}
    }
  };
}

function subscriptionEvent({
  eventName = 'subscription_created',
  checkout,
  subscriptionId = LEMON_SUBSCRIPTION,
  customerId = LEMON_CUSTOMER
}) {
  const cancelled = eventName === 'subscription_cancelled';
  return {
    meta: {event_name: eventName, custom_data: checkout},
    data: {
      type: 'subscriptions',
      id: String(subscriptionId),
      attributes: {
        store_id: 1,
        customer_id: customerId,
        variant_id: 101,
        status: cancelled ? 'cancelled' : 'active',
        cancelled,
        renews_at: RENEWS_AT,
        created_at: NOW.toISOString(),
        updated_at: NOW.toISOString(),
        test_mode: false
      }
    }
  };
}

function invoice({id, billingReason = 'initial', checkout = null, subscriptionId = LEMON_SUBSCRIPTION, customerId = LEMON_CUSTOMER}) {
  return {
    meta: {event_name: 'subscription_payment_success', ...(checkout ? {custom_data: checkout} : {})},
    data: {
      type: 'subscription-invoices',
      id,
      attributes: {
        store_id: 1,
        customer_id: customerId,
        subscription_id: subscriptionId,
        billing_reason: billingReason,
        currency: 'USD',
        status: 'paid',
        total: 49900,
        created_at: NOW.toISOString(),
        updated_at: NOW.toISOString(),
        test_mode: false
      }
    }
  };
}

function signed(payload) {
  const rawBody = Buffer.from(JSON.stringify(payload));
  return {rawBody, signature: calculateLemonSqueezySignature(rawBody, SECRET), eventName: payload.meta.event_name};
}

async function fixture({activations = 1} = {}) {
  const {authority, publicKey} = createAuthority();
  const store = createMemoryLicenseFulfillmentStore();
  const delivery = createMemoryLicenseDeliverySink();
  const fulfillment = createLicenseFulfillmentService({
    authority,
    store,
    deliveryProvider: delivery,
    variantResolver: async () => '101',
    clock
  });
  const checkouts = [];
  for (let index = 1; index <= activations; index += 1) {
    const prepared = await fulfillment.prepareActivation({
      activationId: 'activation_b0' + index,
      customerId: 'cus_witness_000' + index,
      customerEmail: 'buyer' + index + '@example.com',
      plan: 'pro',
      repoUrl: REPOSITORY,
      repositoryBinding: binding()
    });
    checkouts.push(prepared.checkoutMetadata);
  }

  const subscriptions = new Map([
    [String(LEMON_SUBSCRIPTION), lemonSubscription()],
    ['70002', lemonSubscription({id: 70002})]
  ]);
  const resolver = createLemonSqueezySubscriptionResolver({
    apiKey: 'test-api-key',
    fetchImpl: async (url) => {
      const body = subscriptions.get(decodeURIComponent(String(url).split('/').pop()));
      return {ok: Boolean(body), status: body ? 200 : 404, async json() { return body || {errors: [{detail: 'not found'}]}; }};
    },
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
  return {authority, publicKey, store, delivery, fulfillment, checkouts, subscriptions, adapter};
}

async function purchase(fx) {
  const created = await fx.adapter.handleWebhook(signed(subscriptionEvent({checkout: fx.checkouts[0]})));
  const paid = await fx.adapter.handleWebhook(signed(invoice({id: '80001', checkout: fx.checkouts[0]})));
  return {created, paid};
}

test('a first purchase issues the licence when Lemon\'s customer id differs from the WITNESS customer id', async () => {
  const fx = await fixture();
  const {created, paid} = await purchase(fx);

  assert.equal(created.status, 'processed');
  assert.equal(created.observedOnly, true);
  assert.equal(paid.status, 'processed');
  assert.equal(paid.authorityEvent, 'payment-succeeded');
  assert.equal(paid.authorityState, 'active');
  assert.equal(paid.license.payload.customerId, WITNESS_CUSTOMER);

  const record = await fx.store.get('activation_b01');
  assert.deepEqual(record.providerAccount, {
    provider: 'lemon-squeezy',
    customerId: String(LEMON_CUSTOMER),
    subscriptionId: String(LEMON_SUBSCRIPTION),
    boundAt: NOW.toISOString()
  });
  assert.equal(record.customerId, WITNESS_CUSTOMER);
  assert.equal(record.latestPayment.providerCustomerId, String(LEMON_CUSTOMER));
  assert.equal(record.delivery.status, 'delivered');
  assert.equal((await fx.delivery.list()).length, 1);

  const verified = verifyLicense(record.license, {
    publicKeys: {'lemon-binding-test': fx.publicKey},
    repoUrl: REPOSITORY,
    requiredFeatures: ['full-scan'],
    expectedPlan: 'pro',
    now: NOW
  });
  assert.equal(verified.expiresAt, RENEWS_AT);
  assert.equal((await fx.authority.getLicense('lic_activation_b01')).customerId, WITNESS_CUSTOMER);
});

test('a renewal without checkout data resolves its activation through the bound subscription', async () => {
  const fx = await fixture();
  await purchase(fx);
  fx.subscriptions.set(String(LEMON_SUBSCRIPTION), lemonSubscription({renewsAt: '2026-12-04T12:00:00.000Z'}));

  const renewed = await fx.adapter.handleWebhook(signed(invoice({id: '80002', billingReason: 'renewal'})));
  assert.equal(renewed.status, 'processed');
  assert.equal(renewed.authorityEvent, 'renew');
  assert.equal(renewed.licenseId, 'lic_activation_b01');
  assert.equal((await fx.authority.getLicense('lic_activation_b01')).leaseGeneration, 2);
  assert.equal((await fx.store.get('activation_b01')).latestPayment.entitlementExpiresAt, '2026-12-04T12:00:00.000Z');
});

test('a payment without checkout data before its subscription is bound is refused, and processed once it is', async () => {
  const fx = await fixture();
  const early = signed(invoice({id: '80003'}));

  await assert.rejects(fx.adapter.handleWebhook(early), (error) => error.code === 'LEMON_ACTIVATION_UNRESOLVED');
  assert.equal((await fx.authority.getLicense('lic_activation_b01')).state, 'pending');
  assert.equal((await fx.store.get('activation_b01')).providerAccount, undefined);

  await fx.adapter.handleWebhook(signed(subscriptionEvent({checkout: fx.checkouts[0]})));
  const retried = await fx.adapter.handleWebhook(early);
  assert.equal(retried.status, 'processed');
  assert.equal(retried.authorityEvent, 'payment-succeeded');
  assert.equal((await fx.authority.getLicense('lic_activation_b01')).state, 'active');
});

test('checkout data that names another WITNESS customer is refused before anything is bound', async () => {
  const fx = await fixture();
  const request = signed(invoice({id: '80004', checkout: {...fx.checkouts[0], witness_customer_id: 'cus_someone_else'}}));

  await assert.rejects(fx.adapter.handleWebhook(request), (error) => error.code === 'LEMON_CUSTOMER_MISMATCH');
  assert.equal((await fx.store.get('activation_b01')).providerAccount, undefined);
  assert.equal((await fx.authority.getLicense('lic_activation_b01')).state, 'pending');
});

test('once bound, another Lemon subscription or customer cannot renew or cancel the activation', async () => {
  const fx = await fixture();
  await purchase(fx);
  const before = await fx.store.get('activation_b01');

  await assert.rejects(
    fx.adapter.handleWebhook(signed(invoice({id: '80005', billingReason: 'renewal', checkout: fx.checkouts[0], subscriptionId: 70002}))),
    (error) => error.code === 'FULFILLMENT_PROVIDER_ACCOUNT_MISMATCH'
  );
  await assert.rejects(
    fx.adapter.handleWebhook(signed(invoice({id: '80006', billingReason: 'renewal', checkout: fx.checkouts[0], customerId: 90002}))),
    (error) => error.code === 'LEMON_SUBSCRIPTION_CUSTOMER_MISMATCH'
  );
  await assert.rejects(
    fx.adapter.handleWebhook(signed(subscriptionEvent({eventName: 'subscription_cancelled', checkout: fx.checkouts[0], subscriptionId: 70002}))),
    (error) => error.code === 'FULFILLMENT_PROVIDER_ACCOUNT_MISMATCH'
  );

  const authorityRecord = await fx.authority.getLicense('lic_activation_b01');
  assert.equal(authorityRecord.state, 'active');
  assert.equal(authorityRecord.leaseGeneration, 1);
  assert.deepEqual(await fx.store.get('activation_b01'), before);
});

test('a subscription bound to one activation cannot be bound to another', async () => {
  const fx = await fixture({activations: 2});
  await purchase(fx);

  await assert.rejects(
    fx.adapter.handleWebhook(signed(invoice({id: '80007', checkout: fx.checkouts[1]}))),
    (error) => error.code === 'FULFILLMENT_PROVIDER_SUBSCRIPTION_CONFLICT'
  );
  assert.equal((await fx.store.get('activation_b02')).providerAccount, undefined);
  assert.equal((await fx.authority.getLicense('lic_activation_b02')).state, 'pending');
  assert.equal((await fx.authority.getLicense('lic_activation_b01')).state, 'active');
});

test('the fulfillment service binds once, refuses another pair, and holds direct payments to the bound pair', async () => {
  const fx = await fixture();
  const account = {provider: 'lemon-squeezy', customerId: LEMON_CUSTOMER, subscriptionId: LEMON_SUBSCRIPTION};

  assert.equal((await fx.fulfillment.bindProviderAccount({activationId: 'activation_b01', providerAccount: account})).status, 'bound');
  assert.equal((await fx.fulfillment.bindProviderAccount({
    activationId: 'activation_b01',
    providerAccount: {...account, customerId: String(LEMON_CUSTOMER), subscriptionId: String(LEMON_SUBSCRIPTION)}
  })).status, 'duplicate');
  await assert.rejects(
    fx.fulfillment.bindProviderAccount({activationId: 'activation_b01', providerAccount: {...account, customerId: 90002}}),
    (error) => error.code === 'FULFILLMENT_PROVIDER_ACCOUNT_MISMATCH'
  );
  await assert.rejects(
    fx.fulfillment.bindProviderAccount({activationId: 'activation_b01', providerAccount: {...account, customerId: ''}}),
    (error) => error.code === 'FULFILLMENT_INPUT_INVALID'
  );
  await assert.rejects(
    fx.fulfillment.bindProviderAccount({activationId: 'activation_missing', providerAccount: account}),
    (error) => error.code === 'FULFILLMENT_ACTIVATION_NOT_FOUND'
  );

  const found = await fx.fulfillment.findActivationByProviderSubscription({provider: 'lemon-squeezy', subscriptionId: LEMON_SUBSCRIPTION});
  assert.equal(found.activationId, 'activation_b01');
  assert.equal(found.licenseId, 'lic_activation_b01');
  assert.equal(await fx.fulfillment.findActivationByProviderSubscription({provider: 'lemon-squeezy', subscriptionId: 79999}), null);

  const payment = {
    authenticated: true,
    provider: 'lemon-squeezy',
    eventId: 'evt_direct_001',
    eventHash: 'a'.repeat(64),
    billingReason: 'initial',
    status: 'paid',
    plan: 'pro',
    customerId: WITNESS_CUSTOMER,
    repository: REPOSITORY,
    currency: 'USD',
    amountMinor: 49900,
    variantId: '101',
    subscriptionId: '70002',
    providerCustomerId: String(LEMON_CUSTOMER),
    entitlementExpiresAt: RENEWS_AT
  };
  await assert.rejects(
    fx.fulfillment.fulfillPayment({activationId: 'activation_b01', payment}),
    (error) => error.code === 'FULFILLMENT_PROVIDER_ACCOUNT_MISMATCH'
  );
  const {providerCustomerId, ...withoutCustomer} = payment;
  void providerCustomerId;
  await assert.rejects(
    fx.fulfillment.fulfillPayment({activationId: 'activation_b01', payment: {...withoutCustomer, subscriptionId: String(LEMON_SUBSCRIPTION)}}),
    (error) => error.code === 'FULFILLMENT_PROVIDER_ACCOUNT_MISMATCH'
  );
  assert.equal((await fx.authority.getLicense('lic_activation_b01')).state, 'pending');

  const paid = await fx.fulfillment.fulfillPayment({activationId: 'activation_b01', payment: {...payment, subscriptionId: String(LEMON_SUBSCRIPTION)}});
  assert.equal(paid.status, 'processed');
  assert.equal((await fx.authority.getLicense('lic_activation_b01')).state, 'active');
});

test('the PostgreSQL store finds an activation by its bound subscription, without a transaction, and refuses two', async () => {
  const calls = [];
  let rows = [];
  const pool = {
    async query(sql, params) {
      calls.push({text: sql.replace(/\s+/g, ' ').trim(), params});
      return {rows};
    },
    async connect() {
      throw new Error('a lookup does not open a transaction');
    }
  };
  const store = createPostgresLicenseFulfillmentStore({pool});
  const query = {provider: 'lemon-squeezy', subscriptionId: '70001'};

  assert.equal(await store.findByProviderSubscription(query), null);
  rows = [{record: {activationId: 'activation_a'}}];
  assert.equal((await store.findByProviderSubscription(query)).activationId, 'activation_a');
  rows = [{record: {activationId: 'activation_a'}}, {record: {activationId: 'activation_b'}}];
  await assert.rejects(store.findByProviderSubscription(query), (error) => error.code === 'FULFILLMENT_PROVIDER_SUBSCRIPTION_AMBIGUOUS');
  await assert.rejects(
    store.findByProviderSubscription({provider: 'lemon-squeezy', subscriptionId: ''}),
    (error) => error.code === 'FULFILLMENT_PROVIDER_ACCOUNT_INVALID'
  );

  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0].params, ['lemon-squeezy', '70001']);
  assert.match(
    calls[0].text,
    /^SELECT record FROM witness_license_fulfillment WHERE record->'providerAccount'->>'provider' = \$1 AND record->'providerAccount'->>'subscriptionId' = \$2 ORDER BY activation_id LIMIT 2$/
  );
});

test('PostgreSQL binding locks the activation and the subscription before it writes', async () => {
  const calls = [];
  let stored = {
    schema: 'witness-billing-fulfillment.v1',
    recordSchema: 'witness-license-fulfillment-record.v1',
    activationId: 'activation_pg_01',
    licenseId: 'lic_activation_pg_01',
    customerId: WITNESS_CUSTOMER,
    customerEmail: 'buyer@example.com',
    plan: 'pro',
    repoUrl: REPOSITORY,
    addOnIds: [],
    status: 'prepared',
    paymentHistory: [],
    latestPayment: null,
    license: null,
    delivery: null,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString()
  };
  const run = async (sql, params = []) => {
    const text = sql.replace(/\s+/g, ' ').trim();
    calls.push({text, params});
    if (text === 'SELECT record FROM witness_license_fulfillment WHERE activation_id = $1') {
      return {rows: stored.activationId === params[0] ? [{record: stored}] : []};
    }
    if (text.includes("record->'providerAccount'")) {
      const match = stored.providerAccount?.provider === params[0] && stored.providerAccount?.subscriptionId === params[1];
      return {rows: match ? [{record: stored}] : []};
    }
    if (text.startsWith('INSERT INTO witness_license_fulfillment')) {
      stored = JSON.parse(params[6]);
      return {rows: [{record: stored}]};
    }
    return {rows: []};
  };
  const pool = {query: run, async connect() { return {query: run, release() {}}; }};
  const service = createLicenseFulfillmentService({
    authority: createAuthority().authority,
    store: createPostgresLicenseFulfillmentStore({pool}),
    clock
  });
  const providerAccount = {provider: 'lemon-squeezy', customerId: '90001', subscriptionId: '70001'};

  assert.equal((await service.bindProviderAccount({activationId: 'activation_pg_01', providerAccount})).status, 'bound');
  const texts = calls.map((call) => call.text);
  const locks = calls.filter((call) => call.text.startsWith('SELECT pg_advisory_xact_lock'));
  assert.equal(texts[0], 'BEGIN');
  assert.deepEqual(locks.map((call) => call.params[0].replace(/[0-9a-f]{32}$/, '<hash>')), ['activation_pg_01', 'provider-subscription:<hash>']);
  const insertAt = texts.findIndex((text) => text.startsWith('INSERT INTO'));
  assert.ok(insertAt > texts.findIndex((text) => text.includes("record->'providerAccount'")));
  assert.ok(insertAt > calls.indexOf(locks[1]));
  assert.equal(texts.at(-1), 'COMMIT');
  assert.deepEqual(stored.providerAccount, {...providerAccount, boundAt: NOW.toISOString()});

  assert.equal((await service.bindProviderAccount({activationId: 'activation_pg_01', providerAccount})).status, 'duplicate');
  assert.equal(calls.filter((call) => call.text.startsWith('INSERT INTO')).length, 1);
});
