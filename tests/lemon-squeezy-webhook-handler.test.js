import test from 'node:test';
import assert from 'node:assert/strict';

import defaultHandler, {config, createLemonSqueezyWebhookHandler} from '../api/webhooks/lemonsqueezy.js';
import {calculateLemonSqueezySignature, createLemonSqueezyBillingAdapter} from '../services/billing/lemon-squeezy-adapter.js';
import {createMemoryBillingIdempotencyStore} from '../services/billing/idempotency-store.js';
import {LicenseAuthority, createMemoryAuthorityStore} from '../services/license-authority/core.js';
import {LicenseAuthorityError} from '../src/license-authority.js';

function request({method = 'POST', body = '{}', headers = {}} = {}) {
  const chunks = Array.isArray(body) ? body : [Buffer.from(body)];
  return {
    method,
    headers: {'x-signature': 'a'.repeat(64), 'x-event-name': 'subscription_created', ...headers},
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk;
    }
  };
}

function response() {
  const res = {statusCode: null, body: null, headers: {}};
  res.setHeader = (name, value) => { res.headers[name.toLowerCase()] = value; };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
}

function recorder() {
  const lines = {warn: [], error: []};
  return {
    lines,
    log: {
      warn: (...args) => lines.warn.push(args.join(' ')),
      error: (...args) => lines.error.push(args.join(' '))
    }
  };
}

function runtimeWith(handleWebhook) {
  const runtime = {calls: [], poolEnded: 0};
  runtime.providers = {lemonSqueezy: {async handleWebhook(input) { runtime.calls.push(input); return handleWebhook(input); }}};
  runtime.pool = {async end() { runtime.poolEnded += 1; }};
  return runtime;
}

async function call(handler, req) {
  const res = response();
  await handler(req, res);
  return res;
}

test('the webhook keeps the raw body for signature verification and answers only POST', async () => {
  assert.equal(config.api.bodyParser, false);
  let started = 0;
  const handler = createLemonSqueezyWebhookHandler({createRuntime: async () => { started += 1; }, log: recorder().log});

  const res = await call(handler, request({method: 'GET'}));
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.allow, 'POST');
  assert.deepEqual(res.body, {ok: false, error: 'METHOD_NOT_ALLOWED'});
  assert.equal(started, 0);
  assert.equal((await call(defaultHandler, request({method: 'PUT'}))).statusCode, 405);
});

test('a processed event reaches the adapter byte for byte, and the pool is closed', async () => {
  const runtime = runtimeWith(async () => ({
    status: 'processed',
    authorityState: 'active',
    authorityEvent: 'payment-succeeded',
    license: {signature: 'never-answered'}
  }));
  const handler = createLemonSqueezyWebhookHandler({createRuntime: async () => runtime, log: recorder().log});
  const raw = '{"meta":{"event_name":"subscription_payment_success"},  "data":{}}';

  const res = await call(handler, request({
    body: [Buffer.from(raw.slice(0, 10)), raw.slice(10)],
    headers: {'x-signature': ['b'.repeat(64), 'c'.repeat(64)], 'x-event-name': 'subscription_payment_success'}
  }));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, {
    ok: true,
    provider: 'lemon-squeezy',
    status: 'processed',
    observedOnly: false,
    authorityState: 'active',
    authorityEvent: 'payment-succeeded'
  });
  assert.equal(runtime.calls.length, 1);
  assert.equal(runtime.calls[0].rawBody.toString('utf8'), raw);
  assert.equal(runtime.calls[0].signature, 'b'.repeat(64));
  assert.equal(runtime.calls[0].eventName, 'subscription_payment_success');
  assert.equal(runtime.poolEnded, 1);
});

test('a refusal answers its code with a status Lemon Squeezy retries on, and logs the code alone', async () => {
  const cases = [
    ['LEMON_SIGNATURE_INVALID', 400],
    ['LICENSE_NOT_FOUND', 400],
    ['BILLING_IDEMPOTENCY_CONFLICT', 400],
    ['FULFILLMENT_PROVIDER_ACCOUNT_MISMATCH', 400],
    ['FULFILLMENT_PROVIDER_SUBSCRIPTION_CONFLICT', 400],
    ['FULFILLMENT_ACTIVATION_CANCELLED', 400],
    ['LEMON_ACTIVATION_UNRESOLVED', 409],
    ['FULFILLMENT_DELIVERY_IN_FLIGHT', 409],
    ['LEMON_SUBSCRIPTION_LOOKUP_FAILED', 502],
    ['RESEND_DELIVERY_REJECTED', 502]
  ];
  for (const [code, status] of cases) {
    const runtime = runtimeWith(async () => { throw new LicenseAuthorityError(code, 'Detail for buyer@example.com.'); });
    const {lines, log} = recorder();
    const res = await call(createLemonSqueezyWebhookHandler({createRuntime: async () => runtime, log}), request());
    assert.equal(res.statusCode, status, code);
    assert.deepEqual(res.body, {ok: false, error: code});
    assert.equal(runtime.poolEnded, 1, code);
    assert.equal(lines.warn.length, 1, code);
    assert.doesNotMatch(lines.warn[0], /buyer@example\.com/);
  }
});

test('any other failure answers 500 without detail, and the detail stays in the server log', async () => {
  const failures = [
    new Error('connect ECONNREFUSED 10.0.0.5:5432'),
    new LicenseAuthorityError('LIVE_VARIANT_NOT_CONFIGURED', 'WITNESS_LEMONSQUEEZY_ENTERPRISE_VARIANT_ID is not configured.')
  ];
  for (const failure of failures) {
    const runtime = runtimeWith(async () => { throw failure; });
    const {lines, log} = recorder();
    const res = await call(createLemonSqueezyWebhookHandler({createRuntime: async () => runtime, log}), request());
    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.body, {ok: false, error: 'WEBHOOK_PROCESSING_FAILED'});
    assert.equal(runtime.poolEnded, 1);
    assert.equal(lines.error.length, 1);
    assert.ok(lines.error[0].includes(failure.message));
  }

  const {lines, log} = recorder();
  const res = await call(createLemonSqueezyWebhookHandler({
    createRuntime: async () => {
      throw new LicenseAuthorityError('LIVE_CONFIG_MISSING', 'Required live billing configuration is missing.', {name: 'WITNESS_LEMONSQUEEZY_API_KEY'});
    },
    log
  }), request());
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, {ok: false, error: 'WEBHOOK_PROCESSING_FAILED'});
  assert.equal(lines.error.length, 1);
});

test('a body over the limit is refused before any runtime starts', async () => {
  let started = 0;
  const handler = createLemonSqueezyWebhookHandler({createRuntime: async () => { started += 1; }, log: recorder().log, maxBodyBytes: 16});
  const res = await call(handler, request({body: [Buffer.alloc(10), Buffer.alloc(10)]}));
  assert.equal(res.statusCode, 413);
  assert.deepEqual(res.body, {ok: false, error: 'WEBHOOK_BODY_TOO_LARGE'});
  assert.equal(started, 0);
});

test('with the real adapter, a forged signature is refused and a signed event is verified on the raw bytes', async () => {
  const secret = 'webhook-handler-test-secret';
  const authority = new LicenseAuthority({
    store: createMemoryAuthorityStore(),
    keyProvider: {async getSigner() { throw new Error('nothing is signed in this test'); }}
  });
  const adapter = createLemonSqueezyBillingAdapter({
    idempotencyStore: createMemoryBillingIdempotencyStore(),
    authority,
    signingSecrets: [secret],
    env: {WITNESS_LEMONSQUEEZY_STORE_ID: '1', WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID: '101'}
  });
  const handler = createLemonSqueezyWebhookHandler({createRuntime: async () => ({providers: {lemonSqueezy: adapter}}), log: recorder().log});
  const body = JSON.stringify({
    meta: {event_name: 'subscription_created', custom_data: {witness_license_id: 'lic_unknown'}},
    data: {type: 'subscriptions', id: '1', attributes: {}}
  });

  const forged = await call(handler, request({body, headers: {'x-signature': calculateLemonSqueezySignature(Buffer.from(body), 'another-secret')}}));
  assert.equal(forged.statusCode, 400);
  assert.deepEqual(forged.body, {ok: false, error: 'LEMON_SIGNATURE_INVALID'});

  const signed = await call(handler, request({body, headers: {'x-signature': calculateLemonSqueezySignature(Buffer.from(body), secret)}}));
  assert.equal(signed.statusCode, 400);
  assert.deepEqual(signed.body, {ok: false, error: 'LICENSE_NOT_FOUND'});
});
