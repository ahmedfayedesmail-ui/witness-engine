import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import {
  assertLicenseTrust,
  assertValidLicense,
  createLicenseSigningBytes,
  loadTrustedLicensePublicKeys
} from '../src/license.js';
import { PRODUCTION_LICENSE_PUBLIC_KEYS, PRODUCTION_TARGET_GRANT_PUBLIC_KEYS, UNLICENSED_DEV, isUnlicensedDevMode } from '../src/trust-roots.js';
import { createDevelopmentLicense } from '../src/dev-license.js';
import { PLAN_FEATURES } from '../src/entitlements.js';
import { buildReport } from '../src/report.js';
import { loadLiveBillingConfig } from '../services/billing/live-activation-gate.js';
import { createConfiguredAuthority } from '../services/license-authority/runtime.js';

// SEC-01: licenses are trusted only through the built-in production key set. Operator-supplied
// keys work only in development mode, which is stamped UNLICENSED-DEV and never unlocks
// production verification of a development license. This file runs in production mode.

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'https://github.com/example/trust-app';
const PROD = {}; // production mode: WITNESS_UNLICENSED_DEV unset
const DEV = {WITNESS_UNLICENSED_DEV: '1'};
delete process.env.WITNESS_UNLICENSED_DEV;

function keyPair() {
  const {publicKey, privateKey} = crypto.generateKeyPairSync('ed25519');
  return {privateKey, publicPem: publicKey.export({type: 'spki', format: 'pem'})};
}

function signedLicense(privateKey, kid, {plan = 'enterprise-shield', extensions} = {}) {
  const now = Date.now();
  const envelope = {
    schema: 'witness-license.v1',
    kid,
    payload: {
      licenseId: 'lic_trust_' + crypto.randomUUID(), customerId: 'customer_trust', plan, repoUrl: REPO,
      issuedAt: new Date(now - 60_000).toISOString(), notBefore: new Date(now - 60_000).toISOString(),
      expiresAt: new Date(now + 86_400_000).toISOString(), features: [...PLAN_FEATURES[plan]], status: 'active',
      ...(extensions ? {extensions} : {})
    },
    signature: ''
  };
  envelope.signature = crypto.sign(null, createLicenseSigningBytes(envelope), privateKey).toString('base64url');
  return envelope;
}

async function keyFile(dir, pem) {
  const file = path.join(dir, crypto.randomUUID() + '.pem');
  await fs.writeFile(file, pem);
  return file;
}

test('built-in production key sets are frozen and hold only Ed25519 keys under non-test ids', () => {
  for (const set of [PRODUCTION_LICENSE_PUBLIC_KEYS, PRODUCTION_TARGET_GRANT_PUBLIC_KEYS]) {
    assert.equal(Object.isFrozen(set), true);
    for (const [kid, pem] of Object.entries(set)) {
      assert.doesNotMatch(kid, /^(dev|test|install|local)/i, kid);
      assert.equal(crypto.createPublicKey(pem).asymmetricKeyType, 'ed25519', kid);
    }
  }
});

// Key ids of licenses found on this machine that are CI, lab or locally minted fixtures
// (verified 2026-10-28). None of them may ever become a production trust root.
test('known fixture license key ids are never built-in production keys', async () => {
  for (const kid of ['ci-ephemeral', 'atlas-lab-2026', 'local-ephemeral', 'e2e-ephemeral', 'dashboard-test', 'deep-case-cli-test']) {
    assert.equal(Object.hasOwn(PRODUCTION_LICENSE_PUBLIC_KEYS, kid), false, kid);
    assert.equal(Object.hasOwn(PRODUCTION_TARGET_GRANT_PUBLIC_KEYS, kid), false, kid);
  }
  const { doctor } = await import('../src/doctor.js');
  const report = await doctor();
  assert.equal(report.trustRoots.productionVerification, Object.keys(PRODUCTION_LICENSE_PUBLIC_KEYS).length ? 'configured' : 'unconfirmed');
  assert.equal(report.trustRoots.publicSiteGrants, Object.keys(PRODUCTION_TARGET_GRANT_PUBLIC_KEYS).length ? 'available' : 'unavailable');
  assert.equal(report.trustRoots.unlicensedDevMode, false);
});

test('development mode needs the exact opt-in value', () => {
  assert.equal(isUnlicensedDevMode(DEV), true);
  for (const value of [undefined, '', '0', 'true', 'yes', ' 1']) assert.equal(isUnlicensedDevMode({WITNESS_UNLICENSED_DEV: value}), false, String(value));
});

test('forged and unknown license keys are refused in production mode', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-trust-'));
  try {
    const attacker = keyPair();
    const file = await keyFile(dir, attacker.publicPem);
    for (const options of [{filePath: file, kid: 'attacker-key'}, {kid: 'attacker-key', env: {WITNESS_LICENSE_PUBLIC_KEY: attacker.publicPem}}, {kid: 'attacker-key', env: {WITNESS_LICENSE_PUBLIC_KEYS: JSON.stringify({'attacker-key': attacker.publicPem})}}]) {
      await assert.rejects(loadTrustedLicensePublicKeys({env: PROD, ...options}), error => error.code === 'LICENSE_KEY_NOT_TRUSTED');
    }
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('a pinned key id is always verified with the built-in key, never an operator key', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-trust-'));
  try {
    const production = keyPair();
    const attacker = keyPair();
    const productionKeys = Object.freeze({'authority-key-prod': production.publicPem});

    const genuine = signedLicense(production.privateKey, 'authority-key-prod');
    const loaded = await loadTrustedLicensePublicKeys({env: PROD, kid: genuine.kid, productionKeys});
    assert.equal(loaded.trust, 'production');
    const verified = assertLicenseTrust(assertValidLicense(genuine, {publicKeys: loaded.publicKeys, repoUrl: REPO}), loaded.trust);
    assert.equal(verified.trust, 'production');
    assert.equal(verified.unlicensedDev, false);

    // Forged license reusing the pinned kid, with the attacker's key supplied: still rejected,
    // in both production and development mode.
    const forged = signedLicense(attacker.privateKey, 'authority-key-prod');
    const attackerFile = await keyFile(dir, attacker.publicPem);
    for (const env of [PROD, DEV]) {
      const keys = await loadTrustedLicensePublicKeys({env, kid: forged.kid, filePath: attackerFile, productionKeys});
      assert.equal(keys.trust, 'production');
      assert.throws(() => assertValidLicense(forged, {publicKeys: keys.publicKeys, repoUrl: REPO}), error => error.code === 'LICENSE_SIGNATURE_INVALID');
    }

    // Tampered claims break the signature.
    const tampered = structuredClone(genuine);
    tampered.payload.expiresAt = new Date(Date.now() + 9 * 365 * 86_400_000).toISOString();
    assert.throws(() => assertValidLicense(tampered, {publicKeys: loaded.publicKeys, repoUrl: REPO}), error => error.code === 'LICENSE_SIGNATURE_INVALID');
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('development licenses are rejected by production verification', async () => {
  const dev = createDevelopmentLicense({repoUrl: REPO});
  assert.equal(dev.license.payload.extensions.development, true);
  assert.equal(dev.license.payload.extensions.commercial.billingStatus, UNLICENSED_DEV);
  await assert.rejects(loadTrustedLicensePublicKeys({env: PROD, kid: dev.kid, filePath: null}), error => error.code === 'LICENSE_KEY_NOT_TRUSTED');

  // Even a development-marked license signed by a production key is refused.
  const production = keyPair();
  const marked = signedLicense(production.privateKey, 'authority-key-prod', {extensions: {development: true}});
  const keys = await loadTrustedLicensePublicKeys({env: PROD, kid: marked.kid, productionKeys: {'authority-key-prod': production.publicPem}});
  const verified = assertValidLicense(marked, {publicKeys: keys.publicKeys, repoUrl: REPO});
  assert.throws(() => assertLicenseTrust(verified, keys.trust), error => error.code === 'LICENSE_DEVELOPMENT_ONLY');
});

test('development mode accepts operator keys and stamps the result UNLICENSED-DEV', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-trust-'));
  try {
    const dev = createDevelopmentLicense({repoUrl: REPO, addOnIds: ['protection-engine']});
    const file = await keyFile(dir, dev.publicKeyPem);
    const keys = await loadTrustedLicensePublicKeys({env: DEV, kid: dev.kid, filePath: file});
    assert.equal(keys.trust, UNLICENSED_DEV);
    const verified = assertLicenseTrust(assertValidLicense(dev.license, {publicKeys: keys.publicKeys, repoUrl: REPO, requiredFeatures: PLAN_FEATURES['enterprise-shield']}), keys.trust);
    assert.equal(verified.trust, UNLICENSED_DEV);
    assert.equal(verified.unlicensedDev, true);
    assert.equal(verified.customerId, 'unlicensed-dev');
    assert.equal(verified.extensions.commercial.notForSale, true);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('CLI: dev-create output is refused by production verification and stamped in development mode', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-trust-cli-'));
  const prodEnv = {...process.env};
  delete prodEnv.WITNESS_UNLICENSED_DEV;
  const run = (args, env) => execFileAsync(process.execPath, [path.join(ROOT, 'bin/witness.js'), ...args], {cwd: ROOT, env});
  try {
    const out = path.join(dir, 'dev-license');
    const created = JSON.parse((await run(['license', 'dev-create', '--repo-url', REPO, '--output', out], prodEnv)).stdout);
    assert.equal(created.trust, UNLICENSED_DEV);
    await assert.rejects(run(['license', 'dev-create', '--repo-url', REPO, '--output', out], prodEnv), error => error.code === 2);

    const verifyArgs = ['license', 'verify', '--license', created.licenseFile, '--public-key', created.publicKeyFile, '--repo-url', REPO];
    await assert.rejects(run(verifyArgs, prodEnv), error => error.code === 13 && /LICENSE_KEY_NOT_TRUSTED/.test(error.stderr));
    const devRun = await run(verifyArgs, {...prodEnv, WITNESS_UNLICENSED_DEV: '1'});
    assert.equal(JSON.parse(devRun.stdout).trust, UNLICENSED_DEV);
    assert.match(devRun.stderr, /UNLICENSED-DEV/);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('live billing and the production Authority refuse to start in development mode', async () => {
  assert.throws(() => loadLiveBillingConfig({env: {...DEV, WITNESS_BILLING_MODE: 'live'}}), error => error.code === 'LIVE_CONFIG_DEV_MODE_FORBIDDEN');
  process.env.WITNESS_UNLICENSED_DEV = '1';
  try {
    await assert.rejects(createConfiguredAuthority({databaseUrl: 'postgresql://unused', keyPath: '/unused', kid: 'unused'}), /cannot start while WITNESS_UNLICENSED_DEV=1/);
  } finally {
    delete process.env.WITNESS_UNLICENSED_DEV;
  }
});

test('scan reports mark development-license runs UNLICENSED-DEV', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-trust-report-'));
  try {
    const base = {schema: 'witness-scan.v5', runId: 'trust-report', mode: 'full', startUrl: 'https://example.test', personas: ['guest'], authorization: {authorized: true}, summary: {}, findings: [], businessTruth: [], graph: {nodes: [], edges: []}, contracts: []};
    const devHtml = await buildReport({...base, license: {plan: 'enterprise-shield', trust: UNLICENSED_DEV}}, dir);
    assert.match(devHtml, /UNLICENSED-DEV:<\/strong> produced with a development license/);
    const prodHtml = await buildReport({...base, license: {plan: 'enterprise-shield', trust: 'production'}}, dir);
    assert.doesNotMatch(prodHtml, /UNLICENSED-DEV/);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});
