import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import { COMMERCIAL_ADDONS, COMMERCIAL_PLANS, unavailableOffers } from '../src/commercial-config.js';
import { assertCommercialPolicy } from '../src/entitlements.js';
import { createLicenseFulfillmentService, createMemoryLicenseFulfillmentStore } from '../services/billing/fulfillment.js';
import { LicenseAuthority, createMemoryAuthorityStore } from '../services/license-authority/core.js';
import { startDemoApp } from '../examples/claim-check/demo-app.mjs';

// What is on sale and the Free/Pro boundary (docs/product-readiness/2026-10-30-commercial-packaging.md).

test('only Free and Pro are on sale; Enterprise Shield is deferred and the Protection Engine add-on withdrawn, at unchanged prices', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(COMMERCIAL_PLANS).map(([id, plan]) => [id, [plan.availability, plan.priceUsd]])),
    {free: ['available', 0], pro: ['available', 499], 'enterprise-shield': ['deferred', 1499]});
  assert.deepEqual([COMMERCIAL_ADDONS['protection-engine'].availability, COMMERCIAL_ADDONS['protection-engine'].priceUsd], ['withdrawn', 999]);
  assert.deepEqual(unavailableOffers({plan: 'pro'}), []);
  const closed = unavailableOffers({plan: 'enterprise-shield', addOnIds: ['protection-engine']});
  assert.deepEqual(closed.map((offer) => [offer.id, offer.availability]), [['enterprise-shield', 'deferred'], ['protection-engine', 'withdrawn']]);
  for (const offer of closed) assert.ok(offer.reason, offer.id);
});

const NOW = new Date('2026-10-30T10:00:00.000Z');
const REPO = 'https://github.com/example/commercial-scope';

function fulfillment({store, authorityStore, allowUnavailableOffers = false}) {
  const {privateKey} = crypto.generateKeyPairSync('ed25519');
  const authority = new LicenseAuthority({
    store: authorityStore,
    keyProvider: {async getSigner() { return {kid: 'commercial-scope-test', async sign(bytes) { return crypto.sign(null, bytes, privateKey).toString('base64url'); }}; }},
    clock: () => new Date(NOW),
    leaseTtlSeconds: 600
  });
  const service = createLicenseFulfillmentService({
    authority,
    store,
    variantResolver: async ({plan, addOnIds}) => (addOnIds?.length ? '303' : plan === 'pro' ? '101' : '202'),
    clock: () => new Date(NOW),
    allowUnavailableOffers
  });
  return {authority, service};
}

function activation(activationId, plan, addOnIds = []) {
  return {
    activationId, customerId: 'customer_' + activationId, customerEmail: 'buyer@example.com', plan, repoUrl: REPO, addOnIds,
    repositoryBinding: {schema: 'witness-repository-binding.v1', status: 'verified', repoUrl: REPO, method: 'test-proof', proofId: 'commercial-scope-proof-001', verifiedAt: '2026-10-30T09:59:00.000Z'}
  };
}

test('a purchase of an offer that is not on sale is refused before any licence or checkout metadata exists', async () => {
  const stores = {store: createMemoryLicenseFulfillmentStore(), authorityStore: createMemoryAuthorityStore()};
  const live = fulfillment(stores);
  for (const [activationId, plan, addOnIds, closed] of [
    ['scope_enterprise_001', 'enterprise-shield', [], ['enterprise-shield']],
    ['scope_enterprise_pe_001', 'enterprise-shield', ['protection-engine'], ['enterprise-shield', 'protection-engine']]
  ]) {
    await assert.rejects(live.service.prepareActivation(activation(activationId, plan, addOnIds)),
      (error) => error.code === 'FULFILLMENT_OFFER_UNAVAILABLE' && JSON.stringify(error.details?.offers?.map((offer) => offer.id)) === JSON.stringify(closed));
    assert.equal(await live.authority.getLicense('lic_' + activationId), null, activationId);
    // Nothing was recorded: the same activation, where the frozen path is allowed, is new rather than a duplicate.
    const frozen = fulfillment({...stores, allowUnavailableOffers: true});
    assert.equal((await frozen.service.prepareActivation(activation(activationId, plan, addOnIds))).status, 'prepared', activationId);
  }
  const pro = await live.service.prepareActivation(activation('scope_pro_001', 'pro'));
  assert.deepEqual([pro.status, pro.checkoutMetadata.witness_plan], ['prepared', 'pro']);
});

test('a saved session needs Pro: the Free plan is refused, Pro and Enterprise Shield are not', () => {
  assert.throws(() => assertCommercialPolicy({plan: 'free'}, {operation: 'signed-in-persona'}),
    (error) => error.code === 'LICENSE_FEATURE_NOT_ENTITLED' && /needs the Pro plan; the Free plan runs signed-out personas only\./.test(error.message));
  for (const plan of ['pro', 'enterprise-shield']) assert.equal(assertCommercialPolicy({plan}, {operation: 'signed-in-persona'}).plan, plan);
  assert.equal(assertCommercialPolicy({plan: 'free'}).plan, 'free');
});

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'witness.js');
const EXAMPLES = path.join(ROOT, 'examples', 'claim-check');
// The child processes keep this run's WITNESS_HOME and nothing else of the host's licence or evidence configuration.
const DEV_ENV = {...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^WITNESS_(LICENSE|EVIDENCE|UNLICENSED)/.test(key))), WITNESS_UNLICENSED_DEV: '1'};

async function cli(args) {
  try {
    const r = await execFileAsync(process.execPath, [BIN, ...args], {cwd: ROOT, env: DEV_ENV, timeout: 90_000, maxBuffer: 16 * 1024 * 1024});
    return {code: 0, stdout: r.stdout, stderr: r.stderr};
  } catch (error) {
    return {code: error.code ?? (error.killed ? -1 : 2), stdout: error.stdout || '', stderr: error.stderr || ''};
  }
}

async function launchable() {
  try { const {chromium} = await import('playwright'); const b = await chromium.launch({headless: true}); await b.close(); return true; } catch { return false; }
}

test('through the CLI, a Free licence with a saved session is refused before the target is contacted; Pro scans and replays with it', async (t) => {
  if (!(await launchable())) { t.skip('Playwright Chromium is not installed'); return; }
  const app = await startDemoApp({mode: 'fault'});
  t.after(() => app.close());
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-commercial-scope-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const repo = path.join(root, 'app');
  await fs.mkdir(repo);
  await execFileAsync('git', ['init', '-q'], {cwd: repo});
  const repoUrl = 'https://github.com/example/commercial-scope';
  const licence = {};
  for (const plan of ['free', 'pro']) {
    const created = await cli(['license', 'dev-create', '--plan', plan, '--repo-url', repoUrl, '--output', path.join(root, plan), '--days', '7']);
    assert.equal(created.code, 0, created.stderr);
    licence[plan] = ['--license', path.join(root, plan, 'license.json'), '--license-public-key', path.join(root, plan, 'public.pem'), '--repo-url', repoUrl];
  }
  const grant = path.join(root, 'grant.json');
  let r = await cli(['target', 'authorize-local', '--url', app.url, '--repo', repo, '--output', grant]);
  assert.equal(r.code, 0, r.stderr);

  // The demo has no sign-in, so the session is empty: the licence boundary does not depend on what a session holds.
  const session = path.join(root, 'customer.storage.json');
  await fs.writeFile(session, JSON.stringify({cookies: [], origins: []}), {mode: 0o600});
  const profiles = path.join(root, 'profiles.json');
  await fs.writeFile(profiles, JSON.stringify({customer: session}));
  const truth = JSON.parse(await fs.readFile(path.join(EXAMPLES, 'truth.json'), 'utf8'));
  const truthFile = path.join(root, 'truth.json');
  await fs.writeFile(truthFile, JSON.stringify({...truth, checks: truth.checks.map((check) => ({...check, personas: ['guest', 'customer']}))}));
  const runs = path.join(root, 'runs');
  // One persona per scan: more than one needs multi-persona collision (Enterprise Shield).
  const scan = (name, plan, persona, ...extra) => cli(['scan', '--url', app.url, '--local', '--grant', grant, '--repo', repo, ...licence[plan], '--personas', persona, '--max-pages', '1',
    '--truth', truthFile, '--write-allowlist', path.join(EXAMPLES, 'declared-reads.json'), '--get-policy', 'declared-only', '--readiness-timeout', '3000', ...extra, '--output', path.join(runs, name)]);

  // Free with a saved session: refused after the licence check, before any request reaches the target.
  let before = app.requests.length;
  r = await scan('free-signed-in', 'free', 'customer', '--profiles', profiles);
  assert.equal(r.code, 13, r.stderr);
  assert.match(r.stderr, /Scanning with a saved session \(signed-in personas\) needs the Pro plan; the Free plan runs signed-out personas only\./);
  assert.equal(app.requests.length, before, 'no request reached the target');

  // Free signed out runs the claim check: the planted contradiction is reported.
  r = await scan('free-guest', 'free', 'guest');
  assert.equal(r.code, 10, r.stderr);

  // Pro with the saved session.
  r = await scan('pro-signed-in', 'pro', 'customer', '--profiles', profiles);
  assert.equal(r.code, 10, r.stderr);
  const finding = JSON.parse(await fs.readFile(path.join(runs, 'pro-signed-in', 'result.json'), 'utf8')).findings.find((f) => f.code === 'BUSINESS-TRUTH-001');
  assert.deepEqual([finding?.persona, finding?.evidence?.checkId], ['customer', 'balance-shown-is-stored']);

  // Replaying the signed-in finding needs the session, and the session needs Pro.
  const replay = (name, plan, ...extra) => cli(['replay', '--bundle', path.join(runs, 'pro-signed-in'), '--check', 'balance-shown-is-stored', '--persona', 'customer', '--grant', grant, '--local', '--repo', repo,
    ...licence[plan], ...extra, '--output', path.join(runs, name)]);
  r = await replay('replay-no-session', 'pro');
  assert.equal(r.code, 22, r.stderr);
  assert.equal(JSON.parse(r.stdout).code, 'REPLAY_PROFILE_REQUIRED');
  before = app.requests.length;
  r = await replay('replay-free', 'free', '--profile', session);
  assert.equal(r.code, 13, r.stderr);
  assert.match(r.stderr, /needs the Pro plan/);
  assert.equal(app.requests.length, before, 'no request reached the target');
  r = await replay('replay-pro', 'pro', '--profile', session);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).status, 'reproduced');
});
