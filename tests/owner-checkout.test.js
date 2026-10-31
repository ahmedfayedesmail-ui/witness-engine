import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import {LicenseAuthority, createMemoryAuthorityStore} from '../services/license-authority/core.js';
import {
  createLicenseFulfillmentService,
  createMemoryLicenseDeliverySink,
  createMemoryLicenseFulfillmentStore
} from '../services/billing/fulfillment.js';
import {createLemonSqueezyCheckoutClient, createLemonSqueezyCheckoutClientFromEnv} from '../services/billing/lemon-squeezy-checkout.js';
import {
  calculateLemonSqueezySignature,
  createLemonSqueezyBillingAdapter,
  createLemonSqueezySubscriptionResolver
} from '../services/billing/lemon-squeezy-adapter.js';
import {createMemoryBillingIdempotencyStore} from '../services/billing/idempotency-store.js';
import {createOwnerAuthorization} from '../src/owner-authorization.js';
import {startOwnerConsole} from '../src/owner-console.js';

const OWNER_KID = 'owner-checkout-test';
const owner = crypto.generateKeyPairSync('ed25519');
const OWNER_PUBLIC_KEYS = Object.freeze({[OWNER_KID]: owner.publicKey.export({type: 'spki', format: 'pem'})});
const REPO = 'https://github.com/example/checkout-app';
const SECRET = 'owner-checkout-webhook-secret';
const LEMON_ENV = Object.freeze({WITNESS_LEMONSQUEEZY_STORE_ID: '1', WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID: '101'});
const CHECKOUT_URL = 'https://witness.lemonsqueezy.com/checkout/custom/0f1e2d3c?signature=abc123';
const CHECKOUT_DATA = Object.freeze({
  witness_activation_id: 'act_test',
  witness_license_id: 'lic_act_test',
  witness_customer_id: 'cus_test',
  witness_repository: REPO,
  witness_plan: 'pro'
});

function grant(scopes, overrides = {}) {
  return createOwnerAuthorization({privateKey: owner.privateKey, kid: OWNER_KID, subject: 'owner:checkout-test', scopes, ttlSeconds: 300, ...overrides});
}

// Answers POST /v1/checkouts as Lemon Squeezy does, echoing the requested expiry and, unless told otherwise, mode.
function fakeLemon({status = 201, testMode = null, url = CHECKOUT_URL, fail = null} = {}) {
  const calls = [];
  async function fetchImpl(target, options) {
    calls.push({url: String(target), method: options.method, headers: options.headers, body: JSON.parse(options.body)});
    if (fail) throw fail;
    const attributes = calls.at(-1).body.data.attributes;
    return {
      ok: status >= 200 && status < 300,
      status,
      async json() {
        return {data: {type: 'checkouts', id: 'chk_' + calls.length, attributes: {
          url,
          expires_at: attributes.expires_at,
          test_mode: testMode === null ? attributes.test_mode : testMode
        }}};
      }
    };
  }
  return {calls, fetchImpl};
}

function checkoutClient(lemon, overrides = {}) {
  return createLemonSqueezyCheckoutClient({
    apiKey: 'lemon-test-api-key',
    storeId: '1',
    variants: {pro: '101'},
    fetchImpl: lemon.fetchImpl,
    clock: () => new Date('2026-10-04T12:00:00.000Z'),
    ...overrides
  });
}

function createAuthority() {
  const {privateKey} = crypto.generateKeyPairSync('ed25519');
  return new LicenseAuthority({
    store: createMemoryAuthorityStore(),
    keyProvider: {
      async getSigner() {
        return {kid: 'owner-checkout-authority', async sign(bytes) { return crypto.sign(null, bytes, privateKey).toString('base64url'); }};
      }
    },
    leaseTtlSeconds: 600
  });
}

async function startConsole(t, {checkout = true, lemonOptions = {}} = {}) {
  const authority = createAuthority();
  const store = createMemoryLicenseFulfillmentStore();
  const delivery = createMemoryLicenseDeliverySink();
  const fulfillment = createLicenseFulfillmentService({authority, store, deliveryProvider: delivery, variantResolver: async () => '101'});
  const lemon = fakeLemon(lemonOptions);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-owner-checkout-'));
  const started = await startOwnerConsole({
    authority,
    ownerPublicKeys: OWNER_PUBLIC_KEYS,
    fulfillmentStore: store,
    fulfillmentService: checkout ? fulfillment : null,
    checkoutClient: checkout
      ? createLemonSqueezyCheckoutClient({apiKey: 'lemon-test-api-key', storeId: '1', variants: {pro: '101'}, fetchImpl: lemon.fetchImpl})
      : null,
    logFile: path.join(dir, 'owner-console-log.jsonl'),
    env: {},
    port: 0
  });
  t.after(async () => {
    started.server.closeAllConnections?.();
    await new Promise((resolve) => started.server.close(resolve));
    await fs.rm(dir, {recursive: true, force: true});
  });
  return {...started, authority, store, delivery, fulfillment, lemon};
}

function post(baseUrl, pathname, body) {
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(new URL(pathname, baseUrl), {
      method: 'POST',
      agent: false,
      headers: {'content-type': 'application/json', 'content-length': Buffer.byteLength(payload)}
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({status: res.statusCode, text, json});
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
}

async function readLog(file) {
  const raw = await fs.readFile(file, 'utf8').catch(() => '');
  return raw.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

function signed(payload) {
  const rawBody = Buffer.from(JSON.stringify(payload));
  return {rawBody, signature: calculateLemonSqueezySignature(rawBody, SECRET), eventName: payload.meta.event_name};
}

test('the checkout client sends the WITNESS data in checkout_data.custom and offers only the plan variant', async () => {
  const lemon = fakeLemon();
  const created = await checkoutClient(lemon).createCheckout({plan: 'pro', email: 'buyer@example.com', custom: {...CHECKOUT_DATA}});

  assert.deepEqual(created, {checkoutId: 'chk_1', url: CHECKOUT_URL, expiresAt: '2026-10-07T12:00:00.000Z', testMode: false});
  assert.equal(lemon.calls.length, 1);
  const [call] = lemon.calls;
  assert.equal(call.url, 'https://api.lemonsqueezy.com/v1/checkouts');
  assert.equal(call.method, 'POST');
  assert.equal(call.headers.Authorization, 'Bearer lemon-test-api-key');
  assert.equal(call.headers['Content-Type'], 'application/vnd.api+json');
  assert.equal(call.headers.Accept, 'application/vnd.api+json');
  assert.deepEqual(call.body, {
    data: {
      type: 'checkouts',
      attributes: {
        checkout_data: {email: 'buyer@example.com', custom: CHECKOUT_DATA},
        product_options: {enabled_variants: [101]},
        expires_at: '2026-10-07T12:00:00.000Z',
        test_mode: false
      },
      relationships: {
        store: {data: {type: 'stores', id: '1'}},
        variant: {data: {type: 'variants', id: '101'}}
      }
    }
  });
});

test('the checkout client refuses what it cannot sell, and a checkout Lemon Squeezy did not create as asked', async () => {
  const refused = [
    ['a plan with no variant', {plan: 'enterprise-shield'}, 'LEMON_CHECKOUT_PLAN_UNAVAILABLE'],
    ['an invalid email', {email: 'not-an-email'}, 'LEMON_CHECKOUT_INPUT_INVALID'],
    ['checkout data that is not WITNESS data', {custom: {...CHECKOUT_DATA, user_id: '7'}}, 'LEMON_CHECKOUT_INPUT_INVALID'],
    ['checkout data that is not text', {custom: {...CHECKOUT_DATA, witness_plan: 7}}, 'LEMON_CHECKOUT_INPUT_INVALID'],
    ['no checkout data', {custom: {}}, 'LEMON_CHECKOUT_INPUT_INVALID']
  ];
  for (const [name, input, code] of refused) {
    const lemon = fakeLemon();
    await assert.rejects(
      checkoutClient(lemon).createCheckout({plan: 'pro', email: 'buyer@example.com', custom: {...CHECKOUT_DATA}, ...input}),
      (error) => error.code === code,
      name
    );
    assert.equal(lemon.calls.length, 0, name);
  }

  const answered = [
    ['a refusal', {status: 422}, {}, 'LEMON_CHECKOUT_REJECTED'],
    ['a checkout URL that is not HTTPS', {url: 'http://witness.lemonsqueezy.com/checkout/custom/1'}, {}, 'LEMON_CHECKOUT_RESPONSE_INVALID'],
    ['a test checkout for a live request', {testMode: true}, {}, 'LEMON_CHECKOUT_MODE_MISMATCH'],
    ['a live checkout for a test request', {testMode: false}, {testMode: true}, 'LEMON_CHECKOUT_MODE_MISMATCH'],
    ['a network failure', {fail: new TypeError('fetch failed')}, {}, 'LEMON_CHECKOUT_REQUEST_FAILED']
  ];
  for (const [name, lemonOptions, clientOptions, code] of answered) {
    const lemon = fakeLemon(lemonOptions);
    await assert.rejects(
      checkoutClient(lemon, clientOptions).createCheckout({plan: 'pro', email: 'buyer@example.com', custom: {...CHECKOUT_DATA}}),
      (error) => error.code === code,
      name
    );
    assert.equal(lemon.calls.length, 1, name);
  }

  for (const [name, options, code] of [
    ['no API key', {apiKey: ''}, 'LEMON_API_KEY_REQUIRED'],
    ['a store id that is not a number', {storeId: 'store-1'}, 'LEMON_CHECKOUT_CONFIG_INVALID'],
    ['no variant', {variants: {}}, 'LEMON_CHECKOUT_CONFIG_INVALID'],
    ['a variant id of zero', {variants: {pro: '0'}}, 'LEMON_CHECKOUT_CONFIG_INVALID'],
    ['an API reached over HTTP', {baseUrl: 'http://api.lemonsqueezy.com/v1'}, 'LEMON_CHECKOUT_CONFIG_INVALID'],
    ['a test mode that is not a boolean', {testMode: 'yes'}, 'LEMON_CHECKOUT_CONFIG_INVALID']
  ]) {
    assert.throws(() => checkoutClient(fakeLemon(), options), (error) => error.code === code, name);
  }
});

test('checkout links are configured by the API key, the store and the variant of a plan on sale, and nothing else', () => {
  const env = {
    WITNESS_LEMONSQUEEZY_API_KEY: 'lemon-test-api-key',
    WITNESS_LEMONSQUEEZY_STORE_ID: '1',
    WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID: '101',
    WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID: '202'
  };
  const client = createLemonSqueezyCheckoutClientFromEnv({env});
  assert.deepEqual(client.plans, ['pro']);
  assert.equal(client.testMode, false);
  for (const name of ['WITNESS_LEMONSQUEEZY_API_KEY', 'WITNESS_LEMONSQUEEZY_STORE_ID', 'WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID']) {
    assert.equal(createLemonSqueezyCheckoutClientFromEnv({env: {...env, [name]: ''}}), null, name);
  }
  assert.throws(
    () => createLemonSqueezyCheckoutClientFromEnv({env: {...env, WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID: 'pro'}}),
    (error) => error.code === 'LEMON_CHECKOUT_CONFIG_INVALID'
  );
});

test('a checkout link from the console becomes a license once Lemon Squeezy confirms the payment', async (t) => {
  const fx = await startConsole(t);
  const checkoutGrant = grant(['checkout:create']);
  const created = await post(fx.url, '/api/owner/checkout', {ownerAuthorization: checkoutGrant, customerEmail: 'Buyer@Example.com', repoUrl: REPO, plan: 'pro'});
  assert.equal(created.status, 200, created.text);
  const summary = created.json.summary;
  assert.equal(summary.ok, true);
  assert.equal(summary.plan, 'pro');
  assert.equal(summary.repoUrl, REPO);
  assert.equal(summary.checkoutUrl, CHECKOUT_URL);
  assert.equal(summary.testMode, false);
  assert.equal(summary.consoleLogged, true);
  assert.match(summary.activationId, /^act_[0-9a-f]{32}$/);
  assert.equal(summary.licenseId, 'lic_' + summary.activationId);
  assert.match(summary.customerId, /^cus_[0-9a-f]{32}$/);
  assert.doesNotMatch(created.text, /buyer@example\.com/i);

  const record = await fx.store.get(summary.activationId);
  assert.equal(record.status, 'prepared');
  assert.equal(record.customerEmail, 'buyer@example.com');
  assert.equal(record.repositoryBinding.method, 'owner-attested');
  assert.equal(record.repositoryBinding.proofId, checkoutGrant.payload.grantId);
  assert.equal((await fx.authority.getLicense(summary.licenseId)).state, 'pending');
  assert.equal(fx.lemon.calls.length, 1);
  const sent = fx.lemon.calls[0].body.data.attributes.checkout_data;
  assert.equal(sent.email, 'buyer@example.com');
  assert.deepEqual(sent.custom, record.checkoutMetadata);

  // Lemon Squeezy echoes checkout_data.custom on its events and assigns its own customer and subscription ids.
  const renewsAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
  const now = new Date().toISOString();
  const resolver = createLemonSqueezySubscriptionResolver({
    apiKey: 'lemon-test-api-key',
    fetchImpl: async () => ({ok: true, status: 200, async json() {
      return {data: {type: 'subscriptions', id: '70001', attributes: {store_id: 1, customer_id: 90001, variant_id: 101, status: 'active', renews_at: renewsAt, test_mode: false}}};
    }})
  });
  const adapter = createLemonSqueezyBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority: fx.authority,
    signingSecrets: [SECRET],
    fulfillmentService: fx.fulfillment,
    subscriptionResolver: resolver,
    env: LEMON_ENV
  });
  const subscriptionCreated = await adapter.handleWebhook(signed({
    meta: {event_name: 'subscription_created', custom_data: sent.custom},
    data: {type: 'subscriptions', id: '70001', attributes: {
      store_id: 1, customer_id: 90001, variant_id: 101, status: 'active', renews_at: renewsAt, created_at: now, updated_at: now, test_mode: false
    }}
  }));
  assert.equal(subscriptionCreated.status, 'processed');
  const paid = await adapter.handleWebhook(signed({
    meta: {event_name: 'subscription_payment_success', custom_data: sent.custom},
    data: {type: 'subscription-invoices', id: '80001', attributes: {
      store_id: 1, customer_id: 90001, subscription_id: 70001, billing_reason: 'initial', currency: 'USD', status: 'paid',
      total: 49900, created_at: now, updated_at: now, test_mode: false
    }}
  }));
  assert.equal(paid.status, 'processed');
  assert.equal(paid.authorityState, 'active');
  assert.equal(paid.license.payload.licenseId, summary.licenseId);
  assert.equal(paid.license.payload.customerId, summary.customerId);
  assert.deepEqual((await fx.delivery.list()).map((message) => message.to), ['buyer@example.com']);

  const overview = await post(fx.url, '/api/owner/overview', {ownerAuthorization: grant(['owner:read'])});
  assert.equal(overview.status, 200, overview.text);
  const activation = overview.json.activations.find((entry) => entry.activationId === summary.activationId);
  assert.equal(activation.status, 'delivered');
  const {boundAt, ...account} = activation.providerAccount;
  assert.deepEqual(account, {provider: 'lemon-squeezy', customerId: '90001', subscriptionId: '70001'});
  assert.ok(Number.isFinite(Date.parse(boundAt)));
  assert.equal(overview.json.health.find((check) => check.id === 'checkout').status, 'ok');

  const log = await readLog(fx.logFile);
  assert.deepEqual(log.filter((entry) => entry.route === 'checkout').map((entry) => entry.outcome), ['allowed', 'checkout-created']);
  assert.equal(log.find((entry) => entry.outcome === 'checkout-created').licenseId, summary.licenseId);
});

test('a checkout link needs a checkout:create grant alone, a buyer, a GitHub repository and a plan on sale', async (t) => {
  const fx = await startConsole(t);
  const body = (overrides = {}) => ({ownerAuthorization: grant(['checkout:create']), customerEmail: 'buyer@example.com', repoUrl: REPO, plan: 'pro', ...overrides});
  const cases = [
    ['no grant', {ownerAuthorization: undefined}, 401, 'OWNER_AUTH_REQUIRED'],
    ['a read grant', {ownerAuthorization: grant(['owner:read'])}, 403, 'OWNER_AUTH_SCOPE_DENIED'],
    ['a grant that can also read', {ownerAuthorization: grant(['checkout:create', 'owner:read'])}, 403, 'OWNER_AUTH_SCOPE_DENIED'],
    ['an issuance grant', {ownerAuthorization: grant(['license:issue', 'manual-override'])}, 403, 'OWNER_AUTH_SCOPE_DENIED'],
    ['a plan not on sale', {plan: 'enterprise-shield'}, 400, 'OWNER_CHECKOUT_PLAN_UNAVAILABLE'],
    ['the free plan', {plan: 'free'}, 400, 'OWNER_CHECKOUT_PLAN_UNAVAILABLE'],
    ['an invalid email', {customerEmail: 'buyer-at-example.com'}, 400, 'OWNER_CHECKOUT_INPUT_INVALID'],
    ['a repository that is not on GitHub', {repoUrl: 'https://gitlab.com/example/checkout-app'}, 400, 'OWNER_CHECKOUT_INPUT_INVALID'],
    ['a customer id with a space', {customerId: 'customer one'}, 400, 'OWNER_CHECKOUT_INPUT_INVALID']
  ];
  for (const [name, overrides, status, code] of cases) {
    const response = await post(fx.url, '/api/owner/checkout', body(overrides));
    assert.equal(response.status, status, name + ': ' + response.text);
    assert.equal(response.json.code, code, name);
  }
  assert.equal(fx.lemon.calls.length, 0);
  assert.deepEqual(await fx.store.list(), []);

  // A refused request does not spend the grant; a created link does, once.
  const once = grant(['checkout:create']);
  const typo = await post(fx.url, '/api/owner/checkout', body({ownerAuthorization: once, customerEmail: 'buyer@example'}));
  assert.equal(typo.json.code, 'OWNER_CHECKOUT_INPUT_INVALID');
  const first = await post(fx.url, '/api/owner/checkout', body({ownerAuthorization: once}));
  assert.equal(first.status, 200, first.text);
  const replay = await post(fx.url, '/api/owner/checkout', body({ownerAuthorization: once}));
  assert.equal(replay.status, 409);
  assert.equal(replay.json.code, 'OWNER_AUTH_REPLAYED');
  assert.equal(fx.lemon.calls.length, 1);
  assert.equal((await fx.store.list()).length, 1);
});

test('without Lemon Squeezy settings nothing is spent, and a checkout Lemon Squeezy refuses cancels its activation', async (t) => {
  const off = await startConsole(t, {checkout: false});
  const refused = await post(off.url, '/api/owner/checkout', {ownerAuthorization: grant(['checkout:create']), customerEmail: 'buyer@example.com', repoUrl: REPO, plan: 'pro'});
  assert.equal(refused.status, 503);
  assert.equal(refused.json.code, 'OWNER_CHECKOUT_NOT_CONFIGURED');
  assert.deepEqual((await readLog(off.logFile)).map((entry) => [entry.outcome, entry.code]), [['failed', 'OWNER_CHECKOUT_NOT_CONFIGURED']]);
  const offView = await post(off.url, '/api/owner/overview', {ownerAuthorization: grant(['owner:read'])});
  assert.equal(offView.json.health.find((check) => check.id === 'checkout').status, 'warning');

  const failing = await startConsole(t, {lemonOptions: {status: 500}});
  const response = await post(failing.url, '/api/owner/checkout', {ownerAuthorization: grant(['checkout:create']), customerEmail: 'buyer@example.com', repoUrl: REPO, plan: 'pro'});
  assert.equal(response.status, 502);
  assert.equal(response.json.code, 'LEMON_CHECKOUT_REJECTED');
  const [record] = await failing.store.list();
  assert.equal(record.status, 'cancelled');
  assert.equal(record.cancellation.reason, 'checkout-not-created');
  assert.equal((await failing.authority.getLicense(record.licenseId)).state, 'cancelled');
  const log = await readLog(failing.logFile);
  assert.deepEqual(log.map((entry) => entry.outcome), ['allowed', 'failed']);
  assert.equal(log[1].code, 'LEMON_CHECKOUT_REJECTED');
  assert.equal(log[1].licenseId, record.licenseId);
});
