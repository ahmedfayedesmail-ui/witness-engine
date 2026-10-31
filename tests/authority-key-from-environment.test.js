import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import pg from 'pg';

import {createLemonSqueezyWebhookHandler} from '../api/webhooks/lemonsqueezy.js';
import {calculateLemonSqueezySignature} from '../services/billing/lemon-squeezy-adapter.js';
import {createLiveBillingRuntime} from '../services/billing/live-runtime.js';
import {createConfiguredAuthority} from '../services/license-authority/runtime.js';

// The production Authority runtime refuses development mode; a shell that sets it must not change these tests.
delete process.env.WITNESS_UNLICENSED_DEV;

// Nothing listens on port 1: a test that reached PostgreSQL would fail instead of passing.
const NO_DATABASE = 'postgresql://witness:unused@127.0.0.1:1/witness_authority';
const SECRET = 'authority-key-environment-test-secret';
const KID = 'rehearsal-environment-key';

function ed25519Pem() {
  return crypto.generateKeyPairSync('ed25519').privateKey.export({type: 'pkcs8', format: 'pem'});
}

// A Vercel sensitive environment variable holding the PEM on one line, its line breaks written as \n.
function escaped(pem) {
  return pem.trimEnd().replace(/\n/g, '\\n');
}

function rehearsalEnv(keyPem) {
  return {
    WITNESS_BILLING_MODE: 'rehearsal',
    WITNESS_REHEARSAL_CONFIRM: 'ENABLE_TEST_MODE_REHEARSAL',
    WITNESS_LEMONSQUEEZY_WEBHOOK_SECRET: SECRET,
    WITNESS_LEMONSQUEEZY_API_KEY: 'test-mode-api-key',
    WITNESS_LEMONSQUEEZY_STORE_ID: '1',
    WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID: '101',
    WITNESS_EMAIL_PROVIDER: 'resend',
    WITNESS_RESEND_API_KEY: 'test-resend-key',
    WITNESS_LICENSE_EMAIL_FROM: 'WITNESS Rehearsal <rehearsal@example.com>',
    WITNESS_AUTHORITY_DATABASE_URL: NO_DATABASE,
    WITNESS_AUTHORITY_KEY_PEM: keyPem,
    WITNESS_AUTHORITY_KEY_ID: KID
  };
}

async function noNetwork() {
  throw new Error('this test has no network');
}

async function withEnv(values, fn) {
  const saved = Object.fromEntries(Object.keys(values).map((name) => [name, process.env[name]]));
  const assign = (entries) => {
    for (const [name, value] of Object.entries(entries)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
  assign(values);
  try {
    return await fn();
  } finally {
    assign(saved);
  }
}

function request(body, signature) {
  return {
    method: 'POST',
    headers: {'x-signature': signature, 'x-event-name': 'subscription_created'},
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(body);
    }
  };
}

function response() {
  const res = {statusCode: null, body: null};
  res.setHeader = () => {};
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
}

function recorder() {
  const lines = [];
  return {lines, log: {warn: (...args) => lines.push(args.join(' ')), error: (...args) => lines.push(args.join(' '))}};
}

test('the Authority runtime reads its signing key from WITNESS_AUTHORITY_KEY_PEM and opens no database connection', async () => {
  const runtime = await withEnv({
    WITNESS_AUTHORITY_DATABASE_URL: NO_DATABASE,
    WITNESS_AUTHORITY_KEY_PEM: escaped(ed25519Pem()),
    WITNESS_AUTHORITY_KEY_FILE: undefined,
    WITNESS_AUTHORITY_KEY_ID: KID
  }, () => createConfiguredAuthority());
  try {
    assert.equal(typeof runtime.authority, 'object');
    assert.ok(runtime.pool instanceof pg.Pool);
    assert.equal(runtime.pool.totalCount, 0);
  } finally {
    await runtime.pool.end();
  }
});

test('the Authority runtime takes exactly one key source and refuses a malformed key', async () => {
  const pem = ed25519Pem();
  for (const [source, message] of [
    [{keyPem: pem, keyPath: '/run/secrets/authority.pem'}, /not both/],
    [{keyPem: null, keyPath: null}, /KEY_FILE is required/],
    [{keyPem: '  ', keyPath: ''}, /KEY_FILE is required/]
  ]) {
    await assert.rejects(createConfiguredAuthority({databaseUrl: NO_DATABASE, kid: KID, ...source}), message);
  }
  await assert.rejects(
    createConfiguredAuthority({databaseUrl: NO_DATABASE, keyPath: null, keyPem: 'not a key', kid: KID}),
    (error) => error.code === 'AUTHORITY_SIGNING_KEY_INVALID'
  );
});

test('the webhook runtime starts from the PEM in its environment and refuses a forged event before any database query', async () => {
  const env = rehearsalEnv(escaped(ed25519Pem()));
  let runtime = null;
  const {lines, log} = recorder();
  const handler = createLemonSqueezyWebhookHandler({
    createRuntime: async () => {
      runtime = await createLiveBillingRuntime({env, fetchImpl: noNetwork});
      return runtime;
    },
    log
  });
  const body = JSON.stringify({
    meta: {event_name: 'subscription_created', test_mode: true},
    data: {type: 'subscriptions', id: '1', attributes: {test_mode: true}}
  });
  const res = response();
  await handler(request(body, calculateLemonSqueezySignature(Buffer.from(body), 'another-secret')), res);

  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, {ok: false, error: 'LEMON_SIGNATURE_INVALID'});
  assert.equal(runtime.config.authority.keySource, 'environment');
  assert.ok(runtime.pool instanceof pg.Pool);
  assert.equal(runtime.pool.totalCount, 0);
  assert.deepEqual(lines, ['WITNESS Lemon Squeezy webhook refused (400): LEMON_SIGNATURE_INVALID']);
});

test('a malformed PEM in the environment stops the webhook runtime with 500, and no key text reaches the log', async () => {
  const pemLines = ed25519Pem().trimEnd().split('\n');
  const keyLine = pemLines[1];
  pemLines[1] = keyLine.slice(0, -8);
  const {lines, log} = recorder();
  const handler = createLemonSqueezyWebhookHandler({
    createRuntime: () => createLiveBillingRuntime({env: rehearsalEnv(pemLines.join('\\n')), fetchImpl: noNetwork}),
    log
  });
  const body = '{}';
  const res = response();
  await handler(request(body, calculateLemonSqueezySignature(Buffer.from(body), SECRET)), res);

  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, {ok: false, error: 'WEBHOOK_PROCESSING_FAILED'});
  assert.equal(lines.length, 1);
  assert.match(lines[0], /AUTHORITY_SIGNING_KEY_INVALID/);
  assert.equal(lines[0].includes(keyLine.slice(24, 56)), false);
  assert.equal(lines[0].includes('PRIVATE KEY'), false);
});
