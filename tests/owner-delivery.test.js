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
import {RESEND_LICENSE_DELIVERY_CONTRACT, createResendLicenseDeliveryProviderFromEnv} from '../services/billing/resend-delivery.js';
import {LicenseAuthorityError} from '../src/license-authority.js';
import {createOwnerAuthorization} from '../src/owner-authorization.js';
import {startOwnerConsole} from '../src/owner-console.js';

// A paid activation whose license email failed, as the webhook leaves it once Lemon Squeezy stops retrying: the owner
// retries the email from the console with a one-time grant.
const OWNER_KID = 'owner-delivery-test';
const owner = crypto.generateKeyPairSync('ed25519');
const OWNER_PUBLIC_KEYS = Object.freeze({[OWNER_KID]: owner.publicKey.export({type: 'spki', format: 'pem'})});
const REPO = 'https://github.com/example/delivery-app';
const BUYER = 'buyer@example.com';

function grant(scopes) {
  return createOwnerAuthorization({privateKey: owner.privateKey, kid: OWNER_KID, subject: 'owner:delivery-test', scopes, ttlSeconds: 300});
}

function createAuthority() {
  const {privateKey} = crypto.generateKeyPairSync('ed25519');
  return new LicenseAuthority({
    store: createMemoryAuthorityStore(),
    keyProvider: {
      async getSigner() {
        return {kid: 'owner-delivery-authority', async sign(bytes) { return crypto.sign(null, bytes, privateKey).toString('base64url'); }};
      }
    },
    leaseTtlSeconds: 600
  });
}

// Refuses as Resend does while failures remain, then hands the message to the memory sink.
function flakyMail() {
  const sink = createMemoryLicenseDeliverySink();
  const state = {failures: 0, attempts: 0};
  const provider = Object.freeze({
    async send(message) {
      state.attempts += 1;
      if (state.failures > 0) {
        state.failures -= 1;
        throw new LicenseAuthorityError('RESEND_DELIVERY_REJECTED', 'Resend rejected the email delivery request.', {status: 403});
      }
      return sink.send(message);
    }
  });
  return {provider, sink, state};
}

async function startConsole(t, {delivery = true} = {}) {
  const authority = createAuthority();
  const store = createMemoryLicenseFulfillmentStore();
  const mail = flakyMail();
  const fulfillment = createLicenseFulfillmentService({
    authority,
    store,
    deliveryProvider: delivery ? mail.provider : null,
    variantResolver: async () => '101'
  });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-owner-delivery-'));
  const started = await startOwnerConsole({
    authority,
    ownerPublicKeys: OWNER_PUBLIC_KEYS,
    fulfillmentStore: store,
    fulfillmentService: fulfillment,
    logFile: path.join(dir, 'owner-console-log.jsonl'),
    env: {},
    port: 0
  });
  t.after(async () => {
    started.server.closeAllConnections?.();
    await new Promise((resolve) => started.server.close(resolve));
    await fs.rm(dir, {recursive: true, force: true});
  });
  return {...started, authority, store, fulfillment, mail};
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

async function prepare(fx, activationId) {
  await fx.fulfillment.prepareActivation({
    activationId,
    customerId: 'cus_' + activationId,
    customerEmail: BUYER,
    plan: 'pro',
    repoUrl: REPO,
    repositoryBinding: {
      schema: 'witness-repository-binding.v1',
      status: 'verified',
      repoUrl: REPO,
      method: 'owner-attested',
      proofId: 'grant-' + activationId,
      verifiedAt: new Date().toISOString()
    }
  });
}

function payment(activationId) {
  return {
    authenticated: true,
    provider: 'lemon-squeezy',
    eventId: 'evt_' + activationId,
    eventHash: crypto.createHash('sha256').update(activationId).digest('hex'),
    billingReason: 'initial',
    status: 'paid',
    plan: 'pro',
    customerId: 'cus_' + activationId,
    repository: REPO,
    currency: 'USD',
    amountMinor: 49900,
    variantId: '101',
    subscriptionId: 'sub_' + activationId,
    entitlementExpiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString()
  };
}

// The payment is confirmed and the license signed; then Resend refuses the email.
async function paidButUndelivered(fx, activationId = 'act_d01') {
  await prepare(fx, activationId);
  fx.mail.state.failures = 1;
  await assert.rejects(
    fx.fulfillment.fulfillAndDeliverPayment({activationId, payment: payment(activationId)}),
    (error) => error.code === 'RESEND_DELIVERY_REJECTED'
  );
  return fx.store.get(activationId);
}

test('the owner retries a failed license email with a one-time license:deliver grant; nothing is signed again', async (t) => {
  const fx = await startConsole(t);
  const failed = await paidButUndelivered(fx);
  assert.equal(failed.status, 'fulfilled');
  assert.equal(failed.delivery.status, 'failed');
  assert.equal(failed.delivery.attempts, 1);
  assert.equal((await fx.mail.sink.list()).length, 0);

  const once = grant(['license:deliver']);
  const sent = await post(fx.url, '/api/owner/deliver', {ownerAuthorization: once, activationId: 'act_d01'});
  assert.equal(sent.status, 200, sent.text);
  assert.equal(sent.json.summary.status, 'processed');
  assert.equal(sent.json.summary.licenseId, 'lic_act_d01');
  assert.equal(sent.json.summary.delivery, 'delivered');
  assert.equal(sent.json.summary.attempts, 2);
  assert.equal(sent.json.summary.consoleLogged, true);
  // The answer names the activation and the license, never the buyer or the license itself.
  assert.doesNotMatch(sent.text, /buyer@example\.com|"license"|"signature"/);

  const messages = await fx.mail.sink.list();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].to, BUYER);
  assert.deepEqual(messages[0].license, failed.license);
  const delivered = await fx.store.get('act_d01');
  assert.equal(delivered.status, 'delivered');
  assert.deepEqual(delivered.license, failed.license);

  const replayed = await post(fx.url, '/api/owner/deliver', {ownerAuthorization: once, activationId: 'act_d01'});
  assert.equal(replayed.status, 409);
  assert.equal(replayed.json.code, 'OWNER_AUTH_REPLAYED');

  // A license already delivered is not sent twice.
  const again = await post(fx.url, '/api/owner/deliver', {ownerAuthorization: grant(['license:deliver']), activationId: 'act_d01'});
  assert.equal(again.status, 200, again.text);
  assert.equal(again.json.summary.status, 'duplicate');
  assert.equal((await fx.mail.sink.list()).length, 1);
  assert.equal(fx.mail.state.attempts, 2);

  const log = await readLog(fx.logFile);
  assert.deepEqual(log.map((entry) => [entry.route, entry.outcome, entry.code || null]), [
    ['deliver', 'allowed', null],
    ['deliver', 'license-delivered', null],
    ['deliver', 'denied', 'OWNER_AUTH_REPLAYED'],
    ['deliver', 'allowed', null],
    ['deliver', 'already-delivered', null]
  ]);
  assert.ok(log.every((entry) => entry.activationId === 'act_d01'));
  assert.doesNotMatch(await fs.readFile(fx.logFile, 'utf8'), /buyer@example\.com/);
});

test('the deliver route refuses the wrong grant, bad input, and an activation with nothing to send', async (t) => {
  const fx = await startConsole(t);
  await prepare(fx, 'act_unpaid');

  for (const [name, body, status, code] of [
    ['no grant', {activationId: 'act_unpaid'}, 401, 'OWNER_AUTH_REQUIRED'],
    ['a read grant', {ownerAuthorization: grant(['owner:read']), activationId: 'act_unpaid'}, 403, 'OWNER_AUTH_SCOPE_DENIED'],
    ['a checkout grant', {ownerAuthorization: grant(['checkout:create']), activationId: 'act_unpaid'}, 403, 'OWNER_AUTH_SCOPE_DENIED'],
    ['a grant that can also read', {ownerAuthorization: grant(['license:deliver', 'owner:read']), activationId: 'act_unpaid'}, 403, 'OWNER_AUTH_SCOPE_DENIED']
  ]) {
    const response = await post(fx.url, '/api/owner/deliver', body);
    assert.equal(response.status, status, name);
    assert.equal(response.json.code, code, name);
  }

  // Bad input is refused before the grant is spent.
  const kept = grant(['license:deliver']);
  for (const activationId of [undefined, '', '   ', '../act_unpaid', 'a'.repeat(129), 7]) {
    const response = await post(fx.url, '/api/owner/deliver', {ownerAuthorization: kept, activationId});
    assert.equal(response.status, 400, String(activationId));
    assert.equal(response.json.code, 'OWNER_DELIVERY_INPUT_INVALID', String(activationId));
  }
  const unpaid = await post(fx.url, '/api/owner/deliver', {ownerAuthorization: kept, activationId: 'act_unpaid'});
  assert.equal(unpaid.status, 409, unpaid.text);
  assert.equal(unpaid.json.code, 'FULFILLMENT_LICENSE_NOT_READY');

  const unknown = await post(fx.url, '/api/owner/deliver', {ownerAuthorization: grant(['license:deliver']), activationId: 'act_unknown'});
  assert.equal(unknown.status, 404, unknown.text);
  assert.equal(unknown.json.code, 'FULFILLMENT_ACTIVATION_NOT_FOUND');
  assert.equal(fx.mail.state.attempts, 0);
});

test('a Resend refusal on retry is answered 502 and counted; a later retry delivers', async (t) => {
  const fx = await startConsole(t);
  await paidButUndelivered(fx);
  fx.mail.state.failures = 1;

  const refused = await post(fx.url, '/api/owner/deliver', {ownerAuthorization: grant(['license:deliver']), activationId: 'act_d01'});
  assert.equal(refused.status, 502, refused.text);
  assert.equal(refused.json.code, 'RESEND_DELIVERY_REJECTED');
  const failed = await fx.store.get('act_d01');
  assert.equal(failed.delivery.status, 'failed');
  assert.equal(failed.delivery.attempts, 2);

  const view = await post(fx.url, '/api/owner/overview', {ownerAuthorization: grant(['owner:read'])});
  assert.equal(view.status, 200, view.text);
  const health = Object.fromEntries(view.json.health.map((check) => [check.id, check]));
  assert.equal(health['license-delivery'].status, 'warning');
  assert.match(health['license-delivery'].message, /^1 license delivery has failed\. Retry each .* license:deliver grant\.$/);

  const retried = await post(fx.url, '/api/owner/deliver', {ownerAuthorization: grant(['license:deliver']), activationId: 'act_d01'});
  assert.equal(retried.status, 200, retried.text);
  assert.equal(retried.json.summary.attempts, 3);
  assert.equal((await fx.mail.sink.list()).length, 1);
});

test('without the email settings the deliver route answers 503 and spends no grant', async (t) => {
  const fx = await startConsole(t, {delivery: false});
  const response = await post(fx.url, '/api/owner/deliver', {ownerAuthorization: grant(['license:deliver']), activationId: 'act_d01'});
  assert.equal(response.status, 503, response.text);
  assert.equal(response.json.code, 'OWNER_DELIVERY_NOT_CONFIGURED');
  const log = await readLog(fx.logFile);
  assert.deepEqual(log.map((entry) => [entry.outcome, entry.code]), [['failed', 'OWNER_DELIVERY_NOT_CONFIGURED']]);
});

test('the console reads the webhook\'s email settings from the environment', () => {
  const env = {
    WITNESS_EMAIL_PROVIDER: 'resend',
    WITNESS_RESEND_API_KEY: 'test-resend-key',
    WITNESS_LICENSE_EMAIL_FROM: 'WITNESS Engine <licensing@example.com>'
  };
  const provider = createResendLicenseDeliveryProviderFromEnv({env});
  assert.equal(provider.contract, RESEND_LICENSE_DELIVERY_CONTRACT);
  assert.equal(typeof provider.send, 'function');
  assert.equal(typeof createResendLicenseDeliveryProviderFromEnv({env: {...env, WITNESS_EMAIL_PROVIDER: 'Resend'}}).send, 'function');

  assert.equal(createResendLicenseDeliveryProviderFromEnv({env: {}}), null);
  for (const name of Object.keys(env)) {
    assert.equal(createResendLicenseDeliveryProviderFromEnv({env: {...env, [name]: ''}}), null, name);
  }
  assert.throws(
    () => createResendLicenseDeliveryProviderFromEnv({env: {...env, WITNESS_EMAIL_PROVIDER: 'smtp'}}),
    (error) => error.code === 'RESEND_PROVIDER_UNSUPPORTED'
  );
  assert.throws(
    () => createResendLicenseDeliveryProviderFromEnv({env: {...env, WITNESS_LICENSE_EMAIL_FROM: 'not-an-address'}}),
    (error) => error.code === 'RESEND_EMAIL_INVALID'
  );
});
