import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {createLemonSqueezyWebhookHandler} from '../api/webhooks/lemonsqueezy.js';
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
import {LicenseAuthority, createMemoryAuthorityStore} from '../services/license-authority/core.js';
import {verifyLicense} from '../src/license.js';
import {assertOwnerViewSafe, buildOwnerOverview} from '../src/owner-console.js';

// Owner decision O2 (2026-10-31): a refund is recorded, and a full refund stops automatic renewal; the license already
// delivered is an offline file and stays valid until its expiresAt.
const NOW = new Date('2026-10-04T12:00:00.000Z');
const SECRET = 'test-lemon-refund-secret';
const REPOSITORY = 'https://github.com/example/refund-repo';
const ENV = Object.freeze({WITNESS_LEMONSQUEEZY_STORE_ID: '1', WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID: '101'});
const LEMON_CUSTOMER = 91001;
const LEMON_SUBSCRIPTION = 71001;
const RENEWS_AT = '2026-11-04T12:00:00.000Z';

function clock() {
  return new Date(NOW);
}

function lemonSubscription(renewsAt = RENEWS_AT) {
  return {
    data: {
      type: 'subscriptions',
      id: String(LEMON_SUBSCRIPTION),
      attributes: {store_id: 1, customer_id: LEMON_CUSTOMER, variant_id: 101, status: 'active', renews_at: renewsAt, test_mode: false}
    }
  };
}

async function fixture() {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const authority = new LicenseAuthority({
    store: createMemoryAuthorityStore(),
    keyProvider: {
      async getSigner() {
        return {kid: 'lemon-refund-test', async sign(bytes) { return crypto.sign(null, bytes, privateKey).toString('base64url'); }};
      }
    },
    clock,
    leaseTtlSeconds: 600
  });
  const store = createMemoryLicenseFulfillmentStore();
  const fulfillment = createLicenseFulfillmentService({
    authority,
    store,
    deliveryProvider: createMemoryLicenseDeliverySink(),
    variantResolver: async () => '101',
    clock
  });
  const prepared = await fulfillment.prepareActivation({
    activationId: 'activation_r01',
    customerId: 'cus_witness_r01',
    customerEmail: 'buyer@example.com',
    plan: 'pro',
    repoUrl: REPOSITORY,
    repositoryBinding: {
      schema: 'witness-repository-binding.v1',
      status: 'verified',
      repoUrl: REPOSITORY,
      method: 'test-proof',
      proofId: 'repo-proof-refund',
      verifiedAt: '2026-10-04T11:59:00.000Z'
    }
  });
  const subscriptions = {current: lemonSubscription()};
  const adapter = createLemonSqueezyBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority,
    signingSecrets: [SECRET],
    fulfillmentService: fulfillment,
    subscriptionResolver: createLemonSqueezySubscriptionResolver({
      apiKey: 'test-api-key',
      fetchImpl: async () => ({ok: true, status: 200, async json() { return subscriptions.current; }}),
      clock
    }),
    env: ENV
  });
  return {authority, publicKey, store, fulfillment, adapter, subscriptions, checkout: prepared.checkoutMetadata};
}

function signed(payload) {
  const rawBody = Buffer.from(JSON.stringify(payload));
  return {rawBody, signature: calculateLemonSqueezySignature(rawBody, SECRET), eventName: payload.meta.event_name};
}

function subscriptionCreated(checkout) {
  return {
    meta: {event_name: 'subscription_created', custom_data: checkout},
    data: {
      type: 'subscriptions',
      id: String(LEMON_SUBSCRIPTION),
      attributes: {store_id: 1, customer_id: LEMON_CUSTOMER, variant_id: 101, status: 'active', renews_at: RENEWS_AT,
        created_at: NOW.toISOString(), updated_at: NOW.toISOString(), test_mode: false}
    }
  };
}

function invoice({id, billingReason = 'initial', checkout = null, eventName = 'subscription_payment_success', status = 'paid', refundedAmount, customerId = LEMON_CUSTOMER, testMode = false}) {
  const refund = eventName === 'subscription_payment_refunded';
  return {
    meta: {event_name: eventName, ...(checkout ? {custom_data: checkout} : {})},
    data: {
      type: 'subscription-invoices',
      id,
      attributes: {
        store_id: 1,
        customer_id: customerId,
        subscription_id: LEMON_SUBSCRIPTION,
        billing_reason: billingReason,
        currency: 'USD',
        status,
        total: 49900,
        refunded: refund && status === 'refunded',
        refunded_at: refund && status === 'refunded' ? '2026-10-06T09:00:00.000Z' : null,
        refunded_amount: refund ? refundedAmount : 0,
        created_at: NOW.toISOString(),
        updated_at: refund ? '2026-10-06T09:00:00.000Z' : NOW.toISOString(),
        test_mode: testMode
      }
    }
  };
}

function refundedInvoice(options = {}) {
  return invoice({id: '81001', eventName: 'subscription_payment_refunded', status: 'refunded', refundedAmount: 49900, ...options});
}

function refundedOrder({id = '61001', checkout, customerId = LEMON_CUSTOMER, variantId = 101, status = 'refunded', refundedAmount = 49900} = {}) {
  return {
    meta: {event_name: 'order_refunded', ...(checkout ? {custom_data: checkout} : {})},
    data: {
      type: 'orders',
      id,
      attributes: {
        store_id: 1,
        customer_id: customerId,
        currency: 'USD',
        status,
        total: 49900,
        refunded: status === 'refunded',
        refunded_at: status === 'refunded' ? '2026-10-06T09:00:00.000Z' : null,
        refunded_amount: refundedAmount,
        first_order_item: {order_id: 61001, product_id: 801, variant_id: variantId, price: 49900},
        created_at: NOW.toISOString(),
        updated_at: '2026-10-06T09:00:00.000Z',
        test_mode: false
      }
    }
  };
}

async function purchase(fx) {
  await fx.adapter.handleWebhook(signed(subscriptionCreated(fx.checkout)));
  return fx.adapter.handleWebhook(signed(invoice({id: '81001', checkout: fx.checkout})));
}

test('a full refund is recorded, the delivered license stays valid until its expiry, and the next renewal is refused', async () => {
  const fx = await fixture();
  const paid = await purchase(fx);
  assert.equal(paid.authorityState, 'active');
  const before = await fx.store.get('activation_r01');

  const refund = signed(refundedInvoice());
  const recorded = await fx.adapter.handleWebhook(refund);
  assert.equal(recorded.status, 'processed');
  assert.equal(recorded.authorityEvent, null);
  assert.equal(recorded.authorityState, 'active');
  assert.equal(recorded.fulfillmentStatus, 'processed');

  const record = await fx.store.get('activation_r01');
  assert.equal(record.status, before.status);
  assert.deepEqual(record.license, before.license);
  assert.equal(record.refunds.length, 1);
  assert.deepEqual(
    {...record.refunds[0], eventHash: undefined},
    {
      provider: 'lemon-squeezy',
      eventKey: 'lemon:subscription_payment_refunded:81001:refunded:49900',
      eventHash: undefined,
      providerEvent: 'subscription_payment_refunded',
      resourceType: 'subscription-invoices',
      resourceId: '81001',
      status: 'refunded',
      refundedAmountMinor: 49900,
      currency: 'USD',
      providerCustomerId: String(LEMON_CUSTOMER),
      subscriptionId: String(LEMON_SUBSCRIPTION),
      refundedAt: '2026-10-06T09:00:00.000Z',
      recordedAt: NOW.toISOString()
    }
  );
  assert.deepEqual(record.renewal, {blocked: true, reason: 'refund', since: NOW.toISOString(), eventKey: 'lemon:subscription_payment_refunded:81001:refunded:49900'});

  // The Authority keeps the license; the file the buyer holds still verifies until its expiresAt, and not after.
  assert.equal((await fx.authority.getLicense('lic_activation_r01')).state, 'active');
  const verify = (now) => verifyLicense(record.license, {
    publicKeys: {'lemon-refund-test': fx.publicKey}, repoUrl: REPOSITORY, requiredFeatures: ['full-scan'], expectedPlan: 'pro', now
  });
  assert.equal(verify(new Date('2026-11-04T11:00:00.000Z')).expiresAt, RENEWS_AT);
  assert.throws(() => verify(new Date('2026-11-04T13:00:00.000Z')), (error) => error.code === 'LICENSE_EXPIRED');

  // Lemon retrying the same refund changes nothing.
  assert.equal((await fx.adapter.handleWebhook(refund)).status, 'duplicate');
  assert.equal((await fx.store.get('activation_r01')).refunds.length, 1);

  // A renewal charged after the refund is refused: no new lease, no new license, no new payment on record.
  fx.subscriptions.current = lemonSubscription('2026-12-04T12:00:00.000Z');
  const generation = (await fx.authority.getLicense('lic_activation_r01')).leaseGeneration;
  await assert.rejects(
    fx.adapter.handleWebhook(signed(invoice({id: '81002', billingReason: 'renewal'}))),
    (error) => error.code === 'FULFILLMENT_RENEWAL_AFTER_REFUND'
  );
  const after = await fx.store.get('activation_r01');
  assert.equal(after.paymentHistory.length, 1);
  assert.deepEqual(after.license, before.license);
  assert.equal((await fx.authority.getLicense('lic_activation_r01')).leaseGeneration, generation);
});

test('partial refunds are recorded one by one and do not stop renewal; the full refund that follows does', async () => {
  const fx = await fixture();
  await purchase(fx);
  await fx.adapter.handleWebhook(signed(refundedInvoice({status: 'partial_refund', refundedAmount: 10000})));
  await fx.adapter.handleWebhook(signed(refundedInvoice({status: 'partial_refund', refundedAmount: 20000})));

  let record = await fx.store.get('activation_r01');
  assert.deepEqual(record.refunds.map((entry) => [entry.status, entry.refundedAmountMinor]), [['partial_refund', 10000], ['partial_refund', 20000]]);
  assert.equal(record.renewal, undefined);

  fx.subscriptions.current = lemonSubscription('2026-12-04T12:00:00.000Z');
  const renewed = await fx.adapter.handleWebhook(signed(invoice({id: '81002', billingReason: 'renewal'})));
  assert.equal(renewed.authorityEvent, 'renew');

  await fx.adapter.handleWebhook(signed(refundedInvoice({id: '81002', billingReason: 'renewal'})));
  record = await fx.store.get('activation_r01');
  assert.equal(record.refunds.length, 3);
  assert.deepEqual(record.renewal, {blocked: true, reason: 'refund', since: NOW.toISOString(), eventKey: 'lemon:subscription_payment_refunded:81002:refunded:49900'});
  await assert.rejects(
    fx.adapter.handleWebhook(signed(invoice({id: '81003', billingReason: 'renewal'}))),
    (error) => error.code === 'FULFILLMENT_RENEWAL_AFTER_REFUND'
  );
});

test('an order refund is recorded through its checkout data and checked against the bound Lemon customer', async () => {
  const fx = await fixture();
  await purchase(fx);

  await assert.rejects(
    fx.adapter.handleWebhook(signed(refundedOrder({id: '61991', checkout: fx.checkout, customerId: 91999}))),
    (error) => error.code === 'FULFILLMENT_PROVIDER_ACCOUNT_MISMATCH'
  );
  await assert.rejects(
    fx.adapter.handleWebhook(signed(refundedOrder({id: '61992', checkout: fx.checkout, variantId: 999}))),
    (error) => error.code === 'LEMON_VARIANT_MISMATCH'
  );
  await assert.rejects(
    fx.adapter.handleWebhook(signed(refundedOrder({id: '61993'}))),
    (error) => error.code === 'LEMON_WITNESS_METADATA_REQUIRED'
  );
  assert.equal((await fx.store.get('activation_r01')).refunds, undefined);

  const recorded = await fx.adapter.handleWebhook(signed(refundedOrder({checkout: fx.checkout})));
  assert.equal(recorded.status, 'processed');
  const record = await fx.store.get('activation_r01');
  assert.equal(record.refunds[0].resourceType, 'orders');
  assert.equal(record.refunds[0].subscriptionId, null);
  assert.equal(record.renewal.blocked, true);
});

test('a refund is refused before the payment it refunds, and recorded once the payment is', async () => {
  const fx = await fixture();
  await fx.adapter.handleWebhook(signed(subscriptionCreated(fx.checkout)));
  const early = signed(refundedInvoice());
  await assert.rejects(fx.adapter.handleWebhook(early), (error) => error.code === 'FULFILLMENT_REFUND_BEFORE_PAYMENT');

  await fx.adapter.handleWebhook(signed(invoice({id: '81001', checkout: fx.checkout})));
  assert.equal((await fx.adapter.handleWebhook(early)).status, 'processed');
  assert.equal((await fx.store.get('activation_r01')).refunds.length, 1);
});

test('a refund event that is not a refund, or not live, is refused', async () => {
  const fx = await fixture();
  await purchase(fx);
  await assert.rejects(
    fx.adapter.handleWebhook(signed(refundedInvoice({status: 'paid'}))),
    (error) => error.code === 'LEMON_REFUND_STATUS_INVALID'
  );
  await assert.rejects(
    fx.adapter.handleWebhook(signed(refundedInvoice({refundedAmount: 0}))),
    (error) => error.code === 'LEMON_AMOUNT_INVALID'
  );
  await assert.rejects(
    fx.adapter.handleWebhook(signed(refundedInvoice({testMode: true}))),
    (error) => error.code === 'LEMON_TEST_MODE_UNSAFE'
  );
  // The status must agree with the amounts: a full refund of less than the total, a partial refund of all of it, or
  // more than was paid, is refused.
  for (const [status, refundedAmount] of [['refunded', 10000], ['partial_refund', 49900], ['partial_refund', 50000]]) {
    await assert.rejects(
      fx.adapter.handleWebhook(signed(refundedInvoice({status, refundedAmount}))),
      (error) => error.code === 'LEMON_REFUND_AMBIGUOUS',
      status + ' ' + refundedAmount
    );
  }
  assert.equal((await fx.store.get('activation_r01')).refunds, undefined);
});

test('over HTTP, a renewal after a refund is answered 400 and a refund before its payment 409', async () => {
  const fx = await fixture();
  const lines = [];
  const handler = createLemonSqueezyWebhookHandler({
    createRuntime: async () => ({providers: {lemonSqueezy: fx.adapter}}),
    log: {warn: (...args) => lines.push(args.join(' ')), error: (...args) => lines.push(args.join(' '))}
  });
  async function post({rawBody, signature, eventName}) {
    const res = {statusCode: null, body: null, setHeader() {}};
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (body) => { res.body = body; return res; };
    await handler({
      method: 'POST',
      headers: {'x-signature': signature, 'x-event-name': eventName},
      async *[Symbol.asyncIterator]() { yield rawBody; }
    }, res);
    return res;
  }

  await post(signed(subscriptionCreated(fx.checkout)));
  const early = await post(signed(refundedInvoice()));
  assert.equal(early.statusCode, 409);
  assert.deepEqual(early.body, {ok: false, error: 'FULFILLMENT_REFUND_BEFORE_PAYMENT'});

  assert.equal((await post(signed(invoice({id: '81001', checkout: fx.checkout})))).statusCode, 200);
  const refunded = await post(signed(refundedInvoice()));
  assert.equal(refunded.statusCode, 200);
  assert.equal(refunded.body.authorityState, 'active');

  fx.subscriptions.current = lemonSubscription('2026-12-04T12:00:00.000Z');
  const renewal = await post(signed(invoice({id: '81002', billingReason: 'renewal'})));
  assert.equal(renewal.statusCode, 400);
  assert.deepEqual(renewal.body, {ok: false, error: 'FULFILLMENT_RENEWAL_AFTER_REFUND'});
  assert.equal(lines.at(-1), 'WITNESS Lemon Squeezy webhook refused (400): FULFILLMENT_RENEWAL_AFTER_REFUND');
});

test('the owner console shows the refund and says what it means, and nothing from the event', async () => {
  const fx = await fixture();
  await purchase(fx);
  await fx.adapter.handleWebhook(signed(refundedInvoice()));

  const view = await buildOwnerOverview({authority: fx.authority, fulfillmentStore: fx.store, env: {}, now: NOW});
  assertOwnerViewSafe(view);
  const activation = view.activations.find((entry) => entry.activationId === 'activation_r01');
  assert.deepEqual(activation.refunds, {count: 1, refundedMinor: 49900, currency: 'USD', latestStatus: 'refunded', latestAt: '2026-10-06T09:00:00.000Z'});
  assert.equal(activation.renewalBlocked, true);
  const check = view.health.find((entry) => entry.id === 'refunds');
  assert.equal(check.status, 'info');
  assert.match(check.message, /1 activation was fully refunded\. Each license already delivered stays valid until its expiry; a renewal payment is refused\./);
});
