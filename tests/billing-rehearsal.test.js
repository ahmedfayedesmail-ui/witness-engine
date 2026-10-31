import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  REHEARSAL_AUTHORITY_KEY_PREFIX,
  assertAuthorityKeyForBillingMode,
  createSafeLiveActivationSummary,
  loadLiveBillingConfig
} from '../services/billing/live-activation-gate.js';
import {createLiveBillingRuntime} from '../services/billing/live-runtime.js';
import {
  calculateLemonSqueezySignature,
  createLemonSqueezyBillingAdapter,
  createLemonSqueezySubscriptionResolver
} from '../services/billing/lemon-squeezy-adapter.js';
import {createLemonSqueezyCheckoutClientFromEnv} from '../services/billing/lemon-squeezy-checkout.js';
import {createMemoryBillingIdempotencyStore} from '../services/billing/idempotency-store.js';
import {
  createLicenseFulfillmentService,
  createMemoryLicenseDeliverySink,
  createMemoryLicenseFulfillmentStore
} from '../services/billing/fulfillment.js';
import {LicenseAuthority, createMemoryAuthorityStore} from '../services/license-authority/core.js';
import {buildOwnerOverview} from '../src/owner-console.js';
import {loadTrustedLicensePublicKeys, verifyLicense} from '../src/license.js';
import {PRODUCTION_LICENSE_PUBLIC_KEYS} from '../src/trust-roots.js';

// A rehearsal runs a whole Pro sale on Lemon Squeezy test mode: every Lemon object carries test_mode=true, and the
// Authority signs with a "rehearsal-" key that no production trust root holds.
const NOW = new Date('2026-10-04T12:00:00.000Z');
const SECRET = 'test-rehearsal-webhook-secret';
const REPOSITORY = 'https://github.com/example/rehearsal-repo';
const KID = 'rehearsal-2026-10';
const LEMON_CUSTOMER = 91001;
const LEMON_SUBSCRIPTION = 71001;
const RENEWS_AT = '2026-11-04T12:00:00.000Z';

const REHEARSAL_ENV = Object.freeze({
  WITNESS_BILLING_MODE: 'rehearsal',
  WITNESS_REHEARSAL_CONFIRM: 'ENABLE_TEST_MODE_REHEARSAL',
  WITNESS_LEMONSQUEEZY_WEBHOOK_SECRET: SECRET,
  WITNESS_LEMONSQUEEZY_API_KEY: 'test-mode-api-key',
  WITNESS_LEMONSQUEEZY_STORE_ID: '1',
  WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID: '101',
  WITNESS_EMAIL_PROVIDER: 'resend',
  WITNESS_RESEND_API_KEY: 'test-resend-key',
  WITNESS_LICENSE_EMAIL_FROM: 'WITNESS Rehearsal <rehearsal@example.com>',
  WITNESS_AUTHORITY_DATABASE_URL: 'postgres://rehearsal.invalid/witness',
  WITNESS_AUTHORITY_KEY_FILE: '/run/secrets/rehearsal-authority.pem',
  WITNESS_AUTHORITY_KEY_ID: KID
});

const LIVE_ENV = Object.freeze({
  ...Object.fromEntries(Object.entries(REHEARSAL_ENV).filter(([name]) => name !== 'WITNESS_REHEARSAL_CONFIRM')),
  WITNESS_BILLING_MODE: 'live',
  WITNESS_LIVE_ACTIVATION_CONFIRM: 'ENABLE_LIVE_BILLING',
  WITNESS_AUTHORITY_KEY_ID: 'authority-2026-10'
});

function refusal(code) {
  return (error) => error.code === code;
}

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
          kid: KID,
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

function lemonSubscription({testMode = true} = {}) {
  return {
    data: {
      type: 'subscriptions',
      id: String(LEMON_SUBSCRIPTION),
      attributes: {store_id: 1, customer_id: LEMON_CUSTOMER, variant_id: 101, status: 'active', renews_at: RENEWS_AT, test_mode: testMode}
    }
  };
}

function subscriptionCreated(checkout, {testMode = true} = {}) {
  return {
    meta: {event_name: 'subscription_created', custom_data: checkout},
    data: {
      type: 'subscriptions',
      id: String(LEMON_SUBSCRIPTION),
      attributes: {
        store_id: 1,
        customer_id: LEMON_CUSTOMER,
        variant_id: 101,
        status: 'active',
        cancelled: false,
        renews_at: RENEWS_AT,
        created_at: NOW.toISOString(),
        updated_at: NOW.toISOString(),
        test_mode: testMode
      }
    }
  };
}

function paymentSucceeded(checkout, {id = '81001', testMode = true} = {}) {
  return {
    meta: {event_name: 'subscription_payment_success', custom_data: checkout},
    data: {
      type: 'subscription-invoices',
      id,
      attributes: {
        store_id: 1,
        customer_id: LEMON_CUSTOMER,
        subscription_id: LEMON_SUBSCRIPTION,
        billing_reason: 'initial',
        currency: 'USD',
        status: 'paid',
        total: 49900,
        created_at: NOW.toISOString(),
        updated_at: NOW.toISOString(),
        test_mode: testMode
      }
    }
  };
}

function signed(payload) {
  const rawBody = Buffer.from(JSON.stringify(payload));
  return {rawBody, signature: calculateLemonSqueezySignature(rawBody, SECRET), eventName: payload.meta.event_name};
}

async function rehearsal({env = REHEARSAL_ENV, testMode = true, subscriptionTestMode = true} = {}) {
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
  const prepared = await fulfillment.prepareActivation({
    activationId: 'activation_r01',
    customerId: 'cus_rehearsal_0001',
    customerEmail: 'owner@example.com',
    plan: 'pro',
    repoUrl: REPOSITORY,
    repositoryBinding: {
      schema: 'witness-repository-binding.v1',
      status: 'verified',
      repoUrl: REPOSITORY,
      method: 'owner-attested',
      proofId: 'grant-rehearsal-0001',
      verifiedAt: '2026-10-04T11:59:00.000Z'
    }
  });
  const resolver = createLemonSqueezySubscriptionResolver({
    apiKey: 'test-mode-api-key',
    fetchImpl: async () => ({ok: true, status: 200, async json() { return lemonSubscription({testMode: subscriptionTestMode}); }}),
    clock,
    testMode
  });
  const adapter = createLemonSqueezyBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority,
    signingSecrets: [SECRET],
    fulfillmentService: fulfillment,
    subscriptionResolver: resolver,
    env,
    testMode
  });
  return {authority, publicKey, store, delivery, checkout: prepared.checkoutMetadata, adapter};
}

test('the gate accepts a test-mode rehearsal only where rehearsal is allowed', () => {
  // The live preflight commands keep the default and refuse it.
  assert.throws(() => loadLiveBillingConfig({env: REHEARSAL_ENV}), refusal('LIVE_CONFIG_MODE_INVALID'));

  const config = loadLiveBillingConfig({env: REHEARSAL_ENV, allowRehearsal: true});
  assert.equal(config.mode, 'rehearsal');
  assert.equal(config.testMode, true);
  const summary = createSafeLiveActivationSummary(config);
  assert.equal(summary.mode, 'rehearsal');
  assert.equal(summary.testMode, true);
  assert.equal(summary.authority.keyId, KID);
  assert.ok(summary.requiredEnvironment.includes('WITNESS_REHEARSAL_CONFIRM'));
  assert.equal(summary.requiredEnvironment.includes('WITNESS_LIVE_ACTIVATION_CONFIRM'), false);

  const live = createSafeLiveActivationSummary(loadLiveBillingConfig({env: LIVE_ENV, allowRehearsal: true}));
  assert.equal(live.mode, 'live');
  assert.equal(live.testMode, false);
  assert.ok(live.requiredEnvironment.includes('WITNESS_LIVE_ACTIVATION_CONFIRM'));
});

test('the gate refuses an environment that mixes a rehearsal with live billing', () => {
  const rehearse = (patch) => () => loadLiveBillingConfig({env: {...REHEARSAL_ENV, ...patch}, allowRehearsal: true});
  const live = (patch) => () => loadLiveBillingConfig({env: {...LIVE_ENV, ...patch}, allowRehearsal: true});

  assert.throws(rehearse({WITNESS_REHEARSAL_CONFIRM: ''}), refusal('LIVE_CONFIG_MISSING'));
  assert.throws(rehearse({WITNESS_REHEARSAL_CONFIRM: 'ENABLE_LIVE_BILLING'}), refusal('LIVE_ACTIVATION_CONFIRMATION_REQUIRED'));
  assert.throws(rehearse({WITNESS_LIVE_ACTIVATION_CONFIRM: 'ENABLE_LIVE_BILLING'}), refusal('LIVE_CONFIG_MODE_AMBIGUOUS'));
  assert.throws(rehearse({WITNESS_AUTHORITY_KEY_ID: 'authority-2026-10'}), refusal('LIVE_CONFIG_KEY_MODE_MISMATCH'));
  assert.throws(rehearse({WITNESS_UNLICENSED_DEV: '1'}), refusal('LIVE_CONFIG_DEV_MODE_FORBIDDEN'));

  assert.throws(live({WITNESS_REHEARSAL_CONFIRM: 'ENABLE_TEST_MODE_REHEARSAL'}), refusal('LIVE_CONFIG_MODE_AMBIGUOUS'));
  assert.throws(live({WITNESS_LIVE_ACTIVATION_CONFIRM: 'ENABLE_TEST_MODE_REHEARSAL'}), refusal('LIVE_ACTIVATION_CONFIRMATION_REQUIRED'));
  assert.throws(live({WITNESS_AUTHORITY_KEY_ID: KID}), refusal('LIVE_CONFIG_KEY_MODE_MISMATCH'));
  assert.throws(live({WITNESS_BILLING_MODE: 'test'}), refusal('LIVE_CONFIG_MODE_INVALID'));
});

test('a rehearsal key is never a production trust root, and a live key is never a rehearsal key', () => {
  assert.equal(assertAuthorityKeyForBillingMode(KID, 'rehearsal'), KID);
  assert.equal(assertAuthorityKeyForBillingMode('authority-2026-10', 'live'), 'authority-2026-10');
  assert.throws(
    () => assertAuthorityKeyForBillingMode(KID, 'rehearsal', {productionKeys: {[KID]: 'pinned-public-key'}}),
    refusal('LIVE_CONFIG_KEY_MODE_MISMATCH')
  );
  for (const kid of Object.keys(PRODUCTION_LICENSE_PUBLIC_KEYS)) {
    assert.equal(kid.startsWith(REHEARSAL_AUTHORITY_KEY_PREFIX), false, kid);
  }
});

test('a rehearsal purchase issues a license that only development mode accepts', async () => {
  const fx = await rehearsal();
  const created = await fx.adapter.handleWebhook(signed(subscriptionCreated(fx.checkout)));
  const paid = await fx.adapter.handleWebhook(signed(paymentSucceeded(fx.checkout)));
  assert.equal(created.status, 'processed');
  assert.equal(paid.status, 'processed');
  assert.equal(paid.authorityEvent, 'payment-succeeded');

  const record = await fx.store.get('activation_r01');
  assert.equal(record.delivery.status, 'delivered');
  assert.equal(record.license.kid, KID);
  const verified = verifyLicense(record.license, {
    publicKeys: {[KID]: fx.publicKey},
    repoUrl: REPOSITORY,
    requiredFeatures: ['full-scan'],
    expectedPlan: 'pro',
    now: NOW
  });
  assert.equal(verified.expiresAt, RENEWS_AT);

  // A customer CLI trusts only production keys; a rehearsal key verifies only in development mode.
  await assert.rejects(loadTrustedLicensePublicKeys({kid: record.license.kid, env: {}}), refusal('LICENSE_KEY_NOT_TRUSTED'));
});

test('a rehearsal refuses live Lemon Squeezy objects, and live billing refuses test-mode ones', async () => {
  const liveEvents = await rehearsal();
  await assert.rejects(
    liveEvents.adapter.handleWebhook(signed(subscriptionCreated(liveEvents.checkout, {testMode: false}))),
    refusal('LEMON_TEST_MODE_REQUIRED')
  );
  await assert.rejects(
    liveEvents.adapter.handleWebhook(signed(paymentSucceeded(liveEvents.checkout, {testMode: false}))),
    refusal('LEMON_TEST_MODE_REQUIRED')
  );

  const liveSubscription = await rehearsal({subscriptionTestMode: false});
  await liveSubscription.adapter.handleWebhook(signed(subscriptionCreated(liveSubscription.checkout)));
  await assert.rejects(
    liveSubscription.adapter.handleWebhook(signed(paymentSucceeded(liveSubscription.checkout))),
    refusal('LEMON_SUBSCRIPTION_TEST_MODE_REQUIRED')
  );
  assert.equal((await liveSubscription.store.get('activation_r01')).status, 'prepared');
  assert.equal((await liveSubscription.delivery.list()).length, 0);

  const live = await rehearsal({env: LIVE_ENV, testMode: false});
  await assert.rejects(live.adapter.handleWebhook(signed(paymentSucceeded(live.checkout))), refusal('LEMON_TEST_MODE_UNSAFE'));
});

// No database: the refusals below happen before the runtime reaches PostgreSQL.
function unreachablePool() {
  return {
    async query() { return {rows: []}; },
    async connect() { throw new Error('the rehearsal runtime test has no database'); },
    async end() {}
  };
}

test('the webhook runtime wires a rehearsal into the adapter and the subscription lookup', async () => {
  const fx = await rehearsal();
  const lookups = [];
  const runtime = await createLiveBillingRuntime({
    env: REHEARSAL_ENV,
    createAuthority: async ({kid}) => {
      assert.equal(kid, KID);
      return {authority: fx.authority, pool: unreachablePool()};
    },
    fetchImpl: async (url) => {
      lookups.push(String(url));
      return {ok: true, status: 200, async json() { return lemonSubscription({testMode: false}); }};
    }
  });
  assert.equal(runtime.config.mode, 'rehearsal');
  assert.equal(runtime.config.testMode, true);
  assert.equal(runtime.providers.lemonSqueezy.testMode, true);

  await assert.rejects(
    runtime.providers.lemonSqueezy.handleWebhook(signed(subscriptionCreated(fx.checkout, {testMode: false}))),
    refusal('LEMON_TEST_MODE_REQUIRED')
  );
  await assert.rejects(
    runtime.providers.lemonSqueezy.handleWebhook(signed(paymentSucceeded(fx.checkout))),
    refusal('LEMON_SUBSCRIPTION_TEST_MODE_REQUIRED')
  );
  assert.deepEqual(lookups, ['https://api.lemonsqueezy.com/v1/subscriptions/' + LEMON_SUBSCRIPTION]);
});

test('a checkout client from the environment follows the billing mode, and its key must match', () => {
  // A caller cannot choose the mode; WITNESS_BILLING_MODE does.
  assert.equal(createLemonSqueezyCheckoutClientFromEnv({env: REHEARSAL_ENV, testMode: false}).testMode, true);
  assert.equal(createLemonSqueezyCheckoutClientFromEnv({env: LIVE_ENV, testMode: true}).testMode, false);
  assert.throws(
    () => createLemonSqueezyCheckoutClientFromEnv({env: {...REHEARSAL_ENV, WITNESS_AUTHORITY_KEY_ID: 'authority-2026-10'}}),
    refusal('LIVE_CONFIG_KEY_MODE_MISMATCH')
  );
  assert.throws(
    () => createLemonSqueezyCheckoutClientFromEnv({env: {...LIVE_ENV, WITNESS_BILLING_MODE: undefined, WITNESS_AUTHORITY_KEY_ID: KID}}),
    refusal('LIVE_CONFIG_KEY_MODE_MISMATCH')
  );
});

test('the owner console says when billing is a rehearsal', async () => {
  const {authority} = createAuthority();
  const health = async (env) => Object.fromEntries((await buildOwnerOverview({authority, env, now: NOW})).health.map((check) => [check.id, check]));

  const rehearsing = await health(REHEARSAL_ENV);
  assert.equal(rehearsing['live-billing'].status, 'warning');
  assert.match(rehearsing['live-billing'].message, /test-mode rehearsal/);
  assert.match(rehearsing['live-billing'].message, new RegExp(KID));
  assert.equal((await health(LIVE_ENV))['live-billing'].status, 'ok');
});
