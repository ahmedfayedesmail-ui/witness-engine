import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import { LicenseAuthority, createMemoryAuthorityStore } from '../services/license-authority/core.js';
import { createPostgresAuthorityStore } from '../services/license-authority/postgres-store.js';
import { createLicenseFulfillmentService, createMemoryLicenseFulfillmentStore } from '../services/billing/fulfillment.js';
import { createPostgresLicenseFulfillmentStore } from '../services/billing/postgres-fulfillment-store.js';
import { createOwnerAuthorization, verifyOwnerAuthorization } from '../src/owner-authorization.js';
import { assertOwnerViewSafe, createOwnerConsoleLog, startOwnerConsole } from '../src/owner-console.js';
import { PRODUCTION_LICENSE_PUBLIC_KEYS } from '../src/trust-roots.js';

const execFileAsync = promisify(execFile);
const AUTH_BIN = fileURLToPath(new URL('../bin/witness-auth.js', import.meta.url));

const OWNER_KID = 'owner-console-test';
const owner = crypto.generateKeyPairSync('ed25519');
const OWNER_PUBLIC_KEYS = Object.freeze({[OWNER_KID]: owner.publicKey.export({type: 'spki', format: 'pem'})});

const REPO = 'https://github.com/example/console-app';
const EVENT_HASH = crypto.randomBytes(32).toString('hex');
const PROVIDER_TOKEN = 're_' + 'A'.repeat(32);

function createAuthority(store = createMemoryAuthorityStore()) {
  const {privateKey} = crypto.generateKeyPairSync('ed25519');
  return new LicenseAuthority({
    store,
    keyProvider: {
      async getSigner() {
        return {
          kid: 'owner-console-authority',
          async sign(bytes) {
            return crypto.sign(null, bytes, privateKey).toString('base64url');
          }
        };
      }
    },
    leaseTtlSeconds: 600
  });
}

// A paid Pro activation whose license email then failed, as the live runtime would leave it.
async function paidActivation(authority) {
  const store = createMemoryLicenseFulfillmentStore();
  const service = createLicenseFulfillmentService({authority, store, variantResolver: async () => '101'});
  const now = Date.now();
  await service.prepareActivation({
    activationId: 'activation_console_001',
    customerId: 'customer_console_001',
    customerEmail: 'buyer@example.com',
    plan: 'pro',
    repoUrl: REPO,
    repositoryBinding: {
      schema: 'witness-repository-binding.v1',
      status: 'verified',
      repoUrl: REPO,
      method: 'test-proof',
      proofId: 'proof-console-app',
      verifiedAt: new Date(now - 60_000).toISOString()
    }
  });
  const fulfilled = await service.fulfillPayment({
    activationId: 'activation_console_001',
    payment: {
      authenticated: true,
      provider: 'lemon-squeezy',
      eventId: 'evt_console_001',
      eventHash: EVENT_HASH,
      billingReason: 'initial',
      status: 'paid',
      plan: 'pro',
      customerId: 'customer_console_001',
      repository: REPO,
      currency: 'USD',
      amountMinor: 49900,
      variantId: '101',
      subscriptionId: '701',
      entitlementExpiresAt: new Date(now + 30 * 86_400_000).toISOString()
    }
  });
  const record = await store.get('activation_console_001');
  await store.put({
    ...record,
    delivery: {...record.delivery, status: 'failed', attempts: 1, lastError: 'Resend rejected the message: token ' + PROVIDER_TOKEN},
    updatedAt: new Date().toISOString()
  });
  return {store, licenseId: fulfilled.license.payload.licenseId, signature: fulfilled.license.signature};
}

async function startFixture(t, {fulfillment = true} = {}) {
  const authority = createAuthority();
  const paid = fulfillment ? await paidActivation(authority) : null;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-owner-console-'));
  const started = await startOwnerConsole({
    authority,
    ownerPublicKeys: OWNER_PUBLIC_KEYS,
    fulfillmentStore: paid?.store || null,
    logFile: path.join(dir, 'owner-console-log.jsonl'),
    env: {},
    port: 0
  });
  t.after(async () => {
    started.server.closeAllConnections?.();
    await new Promise((resolve) => started.server.close(resolve));
    await fs.rm(dir, {recursive: true, force: true});
  });
  return {...started, authority, paid};
}

function grant(scopes, overrides = {}) {
  return createOwnerAuthorization({privateKey: owner.privateKey, kid: OWNER_KID, subject: 'owner:console-test', scopes, ttlSeconds: 300, ...overrides});
}

function request(baseUrl, {method = 'POST', pathname = '/api/owner/overview', body, headers = {}} = {}) {
  const payload = body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = http.request(new URL(pathname, baseUrl), {
      method,
      agent: false,
      headers: {
        ...(payload === null ? {} : {'content-type': 'application/json', 'content-length': Buffer.byteLength(payload)}),
        ...headers
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({status: res.statusCode, headers: res.headers, text, json});
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function readLog(file) {
  return (await fs.readFile(file, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
}

test('owner console: one-time grants issue and read; nothing secret leaves the server', async (t) => {
  const fx = await startFixture(t);

  const issueGrant = grant(['license:issue', 'manual-override']);
  const issued = await request(fx.url, {pathname: '/api/owner/issue', body: {
    ownerAuthorization: issueGrant, customerId: 'customer_manual_001', repoUrl: 'https://github.com/example/manual-app', plan: 'pro', expiresAt: '+30d'
  }});
  assert.equal(issued.status, 200, issued.text);
  assert.equal(issued.json.summary.billingStatus, 'MANUAL_OVERRIDE');
  assert.equal(issued.json.summary.plan, 'pro');
  assert.equal(issued.json.summary.consoleLogged, true);
  assert.equal(issued.json.license.schema, 'witness-license.v1');
  const manualLicenseId = issued.json.summary.licenseId;

  const readGrant = grant(['owner:read']);
  const read = await request(fx.url, {body: {ownerAuthorization: readGrant}});
  assert.equal(read.status, 200, read.text);
  const view = read.json;
  assert.equal(view.schema, 'witness-owner-console.v1');
  assert.equal(view.owner.grantId, readGrant.payload.grantId);
  assert.equal(view.owner.subject, 'owner:console-test');

  assert.deepEqual(view.licenses.map((license) => license.licenseId).sort(), [fx.paid.licenseId, manualLicenseId].sort());
  assert.ok(view.licenses.every((license) => license.state === 'active'));

  assert.equal(view.activations.length, 1);
  const [activation] = view.activations;
  assert.equal(activation.status, 'fulfilled');
  assert.equal(activation.licenseIssued, true);
  assert.equal(activation.latestPayment.amountMinor, 49900);
  assert.equal(activation.latestPayment.billingReason, 'initial');
  assert.equal(activation.delivery.status, 'failed');
  assert.equal(activation.delivery.lastError, 'Resend rejected the message: token [redacted]');

  const used = view.audit.find((entry) => entry.event === 'owner.authorization.used');
  assert.equal(used.metadata.grantId, issueGrant.payload.grantId);
  assert.equal(used.metadata.subject, 'owner:console-test');
  assert.equal(used.metadata.nonce, undefined);
  assert.ok(view.audit.some((entry) => entry.metadata.billingEventId === 'evt_console_001'));

  const health = Object.fromEntries(view.health.map((check) => [check.id, check]));
  assert.equal(health['production-license-key'].status, Object.keys(PRODUCTION_LICENSE_PUBLIC_KEYS).length ? 'ok' : 'blocker');
  assert.equal(health['development-mode'].status, 'ok');
  assert.equal(health['live-billing'].status, 'warning');
  assert.match(health['live-billing'].message, /LIVE_CONFIG_MISSING \(WITNESS_BILLING_MODE\)/);
  assert.match(health.offers.message, /Enterprise Shield \(deferred\)/);
  assert.match(health.offers.message, /Protection Engine Add-on \(withdrawn\)/);
  assert.equal(health['license-delivery'].status, 'warning');
  assert.equal(health['fulfillment-store'], undefined);

  assert.deepEqual(view.consoleLog.map((entry) => [entry.route, entry.outcome]), [['issue', 'issued'], ['overview', 'allowed']]);

  for (const secret of [
    issueGrant.signature, issueGrant.payload.nonce, readGrant.signature, readGrant.payload.nonce,
    issued.json.license.signature, fx.paid.signature, EVENT_HASH, 'buyer@example.com', PROVIDER_TOKEN
  ]) {
    assert.equal(read.text.includes(secret), false, 'overview must not contain ' + secret.slice(0, 12));
  }

  const replayRead = await request(fx.url, {body: {ownerAuthorization: readGrant}});
  assert.equal(replayRead.status, 409);
  assert.equal(replayRead.json.code, 'OWNER_AUTH_REPLAYED');
  const replayIssue = await request(fx.url, {pathname: '/api/owner/issue', body: {
    ownerAuthorization: issueGrant, customerId: 'customer_manual_002', repoUrl: 'https://github.com/example/manual-app-2', plan: 'pro', expiresAt: '+30d'
  }});
  assert.equal(replayIssue.status, 409);
  assert.equal(replayIssue.json.code, 'OWNER_AUTH_REPLAYED');
  assert.equal((await fx.authority.listLicenses()).length, 2);

  const log = await readLog(fx.logFile);
  assert.deepEqual(log.map((entry) => [entry.route, entry.outcome, entry.code || null]), [
    ['issue', 'issued', null],
    ['overview', 'allowed', null],
    ['overview', 'denied', 'OWNER_AUTH_REPLAYED'],
    ['issue', 'denied', 'OWNER_AUTH_REPLAYED']
  ]);
  assert.equal(log[0].licenseId, manualLicenseId);
  assert.equal(log[2].grantId, readGrant.payload.grantId);
  assert.equal(log[3].grantId, issueGrant.payload.grantId);
  assert.ok(log.every((entry) => entry.schema === 'witness-owner-console-log.v1'));
  const rawLog = await fs.readFile(fx.logFile, 'utf8');
  for (const secret of [issueGrant.signature, issueGrant.payload.nonce, readGrant.signature, readGrant.payload.nonce]) {
    assert.equal(rawLog.includes(secret), false);
  }
});

test('owner console: a missing, mis-scoped, mixed, expired, foreign or unknown-key grant is refused before anything is read', async (t) => {
  const fx = await startFixture(t, {fulfillment: false});
  let reads = 0;
  const listLicenses = fx.authority.listLicenses.bind(fx.authority);
  fx.authority.listLicenses = async (...args) => {
    reads += 1;
    return listLicenses(...args);
  };

  const stranger = crypto.generateKeyPairSync('ed25519');
  const cases = [
    ['no grant', {}, 401, 'OWNER_AUTH_REQUIRED'],
    ['issuance scopes only', {ownerAuthorization: grant(['license:issue', 'manual-override'])}, 403, 'OWNER_AUTH_SCOPE_DENIED'],
    ['read mixed with issuance', {ownerAuthorization: grant(['owner:read', 'license:issue', 'manual-override'])}, 403, 'OWNER_AUTH_SCOPE_DENIED'],
    ['expired', {ownerAuthorization: grant(['owner:read'], {ttlSeconds: 60, now: new Date(Date.now() - 10 * 60_000)})}, 401, 'OWNER_AUTH_EXPIRED'],
    ['signed by another key', {ownerAuthorization: grant(['owner:read'], {privateKey: stranger.privateKey})}, 401, 'OWNER_AUTH_SIGNATURE_INVALID'],
    ['unknown key id', {ownerAuthorization: grant(['owner:read'], {kid: 'owner-unknown'})}, 401, 'OWNER_AUTH_KEY_ID_UNKNOWN'],
    ['not a grant', {ownerAuthorization: {schema: 'witness-owner-authorization.v1'}}, 401, 'OWNER_AUTH_SCHEMA_INVALID'],
    ['body not JSON', '{not json', 400, 'OWNER_CONSOLE_BODY_INVALID']
  ];
  const responses = [];
  for (const [name, body, status, code] of cases) {
    const response = await request(fx.url, {body});
    assert.equal(response.status, status, name + ': ' + response.text);
    assert.equal(response.json.code, code, name);
    responses.push(response);
  }
  assert.deepEqual(responses[1].json.missingScopes, ['owner:read']);
  assert.deepEqual(responses[2].json.extraScopes, ['license:issue', 'manual-override']);

  const readOnIssue = await request(fx.url, {pathname: '/api/owner/issue', body: {
    ownerAuthorization: grant(['owner:read']), customerId: 'customer_x', repoUrl: 'https://github.com/example/x', plan: 'pro', expiresAt: '+30d'
  }});
  assert.equal(readOnIssue.status, 403);
  assert.deepEqual(readOnIssue.json.missingScopes, ['license:issue', 'manual-override']);

  assert.equal(reads, 0);
  assert.equal((await listLicenses()).length, 0);

  const log = await readLog(fx.logFile);
  assert.equal(log.some((entry) => entry.outcome === 'allowed'), false);
  assert.deepEqual(log.map((entry) => entry.code), [...cases.map((item) => item[3]), 'OWNER_AUTH_SCOPE_DENIED']);
  // Only a grant that verified is named: here, the mixed-scope one.
  assert.deepEqual(log.map((entry) => Boolean(entry.grantId)), [false, false, true, false, false, false, false, false, false]);
  assert.equal(log[7].outcome, 'failed');

  const genuine = await request(fx.url, {body: {ownerAuthorization: grant(['owner:read'])}});
  assert.equal(genuine.status, 200, genuine.text);
  assert.equal(reads, 1);
  assert.deepEqual(genuine.json.licenses, []);
  assert.equal(genuine.json.activations, null);
});

test('owner console: same-origin JSON only, a read grant spent once under concurrency, a nonce CSP page', async (t) => {
  const fx = await startFixture(t, {fulfillment: false});
  const body = {ownerAuthorization: grant(['owner:read'])};
  for (const [headers, status] of [
    [{host: 'attacker.example'}, 421],
    [{origin: 'http://attacker.example'}, 403],
    [{'sec-fetch-site': 'cross-site'}, 403],
    [{'content-type': 'text/plain'}, 415]
  ]) {
    const response = await request(fx.url, {body, headers});
    assert.equal(response.status, status, JSON.stringify(headers));
  }
  // Refused at the door: nothing was read, logged or spent.
  assert.equal(await fs.access(fx.logFile).then(() => true, () => false), false);

  const sameOrigin = {origin: 'http://' + new URL(fx.url).host};
  const [first, second] = await Promise.all([
    request(fx.url, {body, headers: sameOrigin}),
    request(fx.url, {body, headers: sameOrigin})
  ]);
  assert.deepEqual([first.status, second.status].sort(), [200, 409]);
  const accepted = first.status === 200 ? first : second;
  assert.equal(accepted.json.activations, null);
  assert.equal(accepted.json.health.find((check) => check.id === 'fulfillment-store').status, 'warning');

  const page = await request(fx.url, {method: 'GET', pathname: '/'});
  assert.equal(page.status, 200);
  const csp = page.headers['content-security-policy'];
  const nonce = /script-src 'nonce-([A-Za-z0-9+/=]+)'/.exec(csp)?.[1];
  assert.ok(nonce, csp);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.ok(page.text.includes('<script nonce="' + nonce + '">'));
  assert.doesNotMatch(page.text, /\son[a-z]+=/i);
  assert.doesNotMatch(page.text, /innerHTML/);
  assert.equal(page.headers['x-frame-options'], 'DENY');
  assert.equal(page.headers['cache-control'], 'no-store');
  assert.match(page.text, /Enterprise Shield \(not on sale\)/);
  const again = await request(fx.url, {method: 'GET', pathname: '/'});
  assert.notEqual(/'nonce-([^']+)'/.exec(again.headers['content-security-policy'])[1], nonce);
});

test('owner console: refuses to start off loopback or without an Authority, the Owner key or a log; reports a store that cannot list', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-owner-console-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const base = {authority: createAuthority(), ownerPublicKeys: OWNER_PUBLIC_KEYS, logFile: path.join(dir, 'log.jsonl'), env: {}, port: 0};
  await assert.rejects(startOwnerConsole({...base, host: '0.0.0.0'}), {code: 'OWNER_CONSOLE_HOST_INVALID'});
  await assert.rejects(startOwnerConsole({...base, authority: null}), {code: 'OWNER_CONSOLE_AUTHORITY_REQUIRED'});
  await assert.rejects(startOwnerConsole({...base, ownerPublicKeys: {}}), {code: 'OWNER_CONSOLE_OWNER_KEY_REQUIRED'});
  await assert.rejects(startOwnerConsole({...base, ownerPublicKeys: null}), {code: 'OWNER_CONSOLE_OWNER_KEY_REQUIRED'});
  await assert.rejects(startOwnerConsole({...base, logFile: ''}), {code: 'OWNER_CONSOLE_LOG_REQUIRED'});
  await assert.rejects(startOwnerConsole({...base, fulfillmentStore: {}}), {code: 'OWNER_CONSOLE_FULFILLMENT_STORE_INVALID'});

  const {listLicenses, listAudit, ...unlistable} = createMemoryAuthorityStore();
  assert.equal(typeof listLicenses, 'function');
  assert.equal(typeof listAudit, 'function');
  const started = await startOwnerConsole({...base, authority: createAuthority(unlistable)});
  t.after(async () => {
    started.server.closeAllConnections?.();
    await new Promise((resolve) => started.server.close(resolve));
  });
  const response = await request(started.url, {body: {ownerAuthorization: grant(['owner:read'])}});
  assert.equal(response.status, 200, response.text);
  assert.equal(response.json.licenses, null);
  assert.equal(response.json.audit, null);
  assert.deepEqual(response.json.health.filter((check) => check.id.startsWith('read-')).map((check) => check.message).sort(), [
    'Could not read audit: AUTHORITY_STORE_LIST_UNSUPPORTED.',
    'Could not read licenses: AUTHORITY_STORE_LIST_UNSUPPORTED.'
  ]);
});

test('PostgreSQL stores list the latest rows, bounded, for the owner console', async () => {
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({sql, params});
      if (/FROM witness_license_authority_records/.test(sql)) {
        return {rows: [
          {record: {licenseId: 'lic_a', updatedAt: '2026-10-01T00:00:00.000Z'}},
          {record: {licenseId: 'lic_b', updatedAt: '2026-10-02T00:00:00.000Z'}}
        ]};
      }
      if (/witness_license_authority_audit/.test(sql)) {
        return {rows: [{entry: {licenseId: 'lic_a', event: 'created'}}, {entry: {licenseId: 'lic_b', event: 'created'}}]};
      }
      return {rows: [{record: {activationId: 'activation_a'}}]};
    },
    async connect() {
      throw new Error('a list does not open a transaction');
    }
  };
  const store = createPostgresAuthorityStore({pool});
  assert.equal((await store.listLicenses({limit: 5000})).length, 2);
  assert.equal((await store.listAudit({limit: 0})).length, 2);
  assert.equal((await createPostgresLicenseFulfillmentStore({pool}).list({limit: 7})).length, 1);
  assert.deepEqual(calls.map((call) => call.params), [[500], [100], [7]]);
  assert.match(calls[0].sql, /ORDER BY updated_at DESC, license_id\s+LIMIT \$1/);
  assert.match(calls[1].sql, /ORDER BY audit_id DESC\s+LIMIT \$1\s+\) AS recent\s+ORDER BY audit_id$/);
  assert.match(calls[2].sql, /FROM witness_license_fulfillment\s+ORDER BY updated_at DESC, activation_id\s+LIMIT \$1/);
  assert.doesNotMatch(calls.map((call) => call.sql).join('\n'), /INSERT|UPDATE|DELETE/);

  const authority = createAuthority(store);
  assert.deepEqual((await authority.listLicenses({limit: 1})).map((record) => record.licenseId), ['lic_b']);
  assert.deepEqual((await authority.listAudit({limit: 1})).map((entry) => entry.licenseId), ['lic_b']);
});

test('the owner overview refuses anything shaped like a key or a secret field', () => {
  assert.doesNotThrow(() => assertOwnerViewSafe({licenses: [{licenseId: 'lic_1'}], activations: [{licenseIssued: true}], audit: [{metadata: {grantId: 'grant_1'}}]}));
  for (const unsafe of [
    {license: {}},
    {nested: [{signature: 'x'}]},
    {payload: {}},
    {nonce: 'n'},
    {lease: {}},
    {secretValues: {}},
    {eventHash: 'h'},
    {customerEmail: 'buyer@example.com'},
    {note: '-----BEGIN PRIVATE KEY-----'}
  ]) {
    assert.throws(() => assertOwnerViewSafe(unsafe), {code: 'OWNER_CONSOLE_VIEW_UNSAFE'}, JSON.stringify(unsafe));
  }
});

test('a corrupt console log stops grant checks instead of being skipped', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-owner-console-log-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'log.jsonl');
  await fs.writeFile(file, '{"outcome":"allowed","grantId":"grant_a"}\n{broken\n');
  const log = createOwnerConsoleLog({file});
  await assert.rejects(log.useReadGrant({grantId: 'grant_b'}), {code: 'OWNER_CONSOLE_LOG_CORRUPT'});
  await assert.rejects(log.tail(), {code: 'OWNER_CONSOLE_LOG_CORRUPT'});

  await fs.writeFile(file, '{"outcome":"allowed","grantId":"grant_a"}\n');
  await assert.rejects(log.useReadGrant({grantId: 'grant_a'}), {code: 'OWNER_AUTH_REPLAYED'});
  await log.useReadGrant({grantId: 'grant_b', route: 'overview'});
  assert.deepEqual((await log.tail()).map((entry) => entry.grantId), ['grant_a', 'grant_b']);
});

async function runAuth(args, env = {}) {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^WITNESS_(AUTHORITY_|OWNER_|UNLICENSED_DEV)/.test(name)));
  try {
    const {stdout, stderr} = await execFileAsync(process.execPath, [AUTH_BIN, ...args], {env: {...inherited, ...env}});
    return {code: 0, stdout, stderr};
  } catch (error) {
    return {code: error.code, stdout: error.stdout, stderr: error.stderr};
  }
}

test('witness-auth grant signs a one-time grant without printing it; console needs the production Authority', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-auth-grant-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const keyFile = path.join(dir, 'owner-private.pem');
  await fs.writeFile(keyFile, owner.privateKey.export({type: 'pkcs8', format: 'pem'}), {mode: 0o600});
  const output = path.join(dir, 'grant.json');
  const args = ['grant', '--owner-key', keyFile, '--kid', OWNER_KID, '--subject', 'owner:cli-test', '--scope', 'owner:read', '--ttl', '120', '--output', output];

  const first = await runAuth(args);
  assert.equal(first.code, 0, first.stderr);
  const printed = JSON.parse(first.stdout);
  const written = JSON.parse(await fs.readFile(output, 'utf8'));
  assert.equal(printed.grantId, written.payload.grantId);
  assert.deepEqual(printed.scopes, ['owner:read']);
  assert.equal(first.stdout.includes(written.signature), false);
  assert.equal(first.stdout.includes(written.payload.nonce), false);
  assert.equal(first.stdout.includes('PRIVATE KEY'), false);
  const verified = verifyOwnerAuthorization(written, {publicKeys: OWNER_PUBLIC_KEYS, requiredScopes: ['owner:read']});
  assert.equal(verified.subject, 'owner:cli-test');
  assert.equal(Date.parse(written.payload.expiresAt) - Date.parse(written.payload.issuedAt), 120_000);

  const again = await runAuth(args);
  assert.equal(again.code, 2);
  assert.match(again.stderr, /Refusing to overwrite/);
  assert.equal(JSON.parse(await fs.readFile(output, 'utf8')).payload.grantId, written.payload.grantId);

  const refusedOutput = path.join(dir, 'refused.json');
  const badScope = await runAuth(['grant', '--owner-key', keyFile, '--kid', OWNER_KID, '--subject', 'owner:cli-test', '--scope', 'admin', '--output', refusedOutput]);
  assert.equal(badScope.code, 14);
  assert.match(badScope.stderr, /unsupported scopes/);
  const tooLong = await runAuth(['grant', '--owner-key', keyFile, '--kid', OWNER_KID, '--subject', 'owner:cli-test', '--scope', 'owner:read', '--ttl', '3600', '--output', refusedOutput]);
  assert.equal(tooLong.code, 14);
  await assert.rejects(fs.access(refusedOutput));

  const consoleRun = await runAuth(['console', '--port', '0'], {WITNESS_OWNER_PUBLIC_KEY: OWNER_PUBLIC_KEYS[OWNER_KID]});
  assert.equal(consoleRun.code, 2);
  assert.match(consoleRun.stderr, /WITNESS_AUTHORITY_DATABASE_URL is required/);
});
