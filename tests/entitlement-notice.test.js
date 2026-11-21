import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { entitlementNotice } from '../src/license-support.js';
import { WitnessLicenseError } from '../src/license.js';
import { createDevelopmentLicense } from '../src/dev-license.js';

// These tests mint development licenses, which only development mode accepts.
process.env.WITNESS_UNLICENSED_DEV = '1';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'witness.js');
const REPO_URL = 'https://github.com/example-owner/entitlement-notice';
const notEntitled = (missingFeatures) => new WitnessLicenseError('LICENSE_FEATURE_NOT_ENTITLED', 'License does not include all required features.', {missingFeatures});

test('the entitlement notice names the missing features and the plans that include them', () => {
  // Enterprise Shield is not on sale (commercial-config availability), so its notices offer no upgrade.
  assert.equal(entitlementNotice(notEntitled(['multi-persona-collision'])),
    '[WITNESS NOTICE]: Collision detection is exclusive to the Enterprise Shield plan, which is not on sale yet.');
  assert.match(entitlementNotice(notEntitled(['cross-origin-observation'])), /^\[WITNESS NOTICE\]: Cross-origin observation is exclusive to the Enterprise Shield plan, which is not on sale yet\.$/);
  assert.match(entitlementNotice(notEntitled(['strict-release-gate'])), /^\[WITNESS NOTICE\]: Enterprise Strict Release Gate is exclusive to the Enterprise Shield plan, which is not on sale yet\.$/);
  assert.match(entitlementNotice(notEntitled(['multi-persona-collision', 'evidence-dashboard'])), /^\[WITNESS NOTICE\]: The Evidence Dashboard\/Collision detection is exclusive to the Enterprise Shield plan, which is not on sale yet\.$/);
  assert.equal(entitlementNotice(notEntitled(['full-scan'])),
    '[WITNESS NOTICE]: Full Scan is included in the Free, Pro and Enterprise Shield plans. Upgrade your shield at witness-engine.com to unlock full visibility.');
  assert.equal(entitlementNotice(notEntitled(['not-a-feature'])), '[WITNESS NOTICE]: not-a-feature is not included in any current WITNESS plan.');
  // Without missingFeatures the notice repeats the error instead of naming a feature it did not check.
  const deep = new WitnessLicenseError('LICENSE_FEATURE_NOT_ENTITLED', 'The selected plan does not include Deep Behavioral Intelligence.');
  assert.match(entitlementNotice(deep), /^\[WITNESS NOTICE\]: The selected plan does not include Deep Behavioral Intelligence\./);
  assert.doesNotMatch(entitlementNotice(deep), /Collision detection/);
});

async function setup(t, plan) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-entitlement-notice-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const dev = createDevelopmentLicense({plan, repoUrl: REPO_URL});
  await fs.writeFile(path.join(dir, 'license.json'), JSON.stringify(dev.license));
  await fs.writeFile(path.join(dir, 'license.pem'), dev.publicKeyPem);
  return {dir, args: ['--license', path.join(dir, 'license.json'), '--license-public-key', path.join(dir, 'license.pem'), '--repo-url', REPO_URL]};
}

function witness(dir, args) {
  const r = spawnSync(process.execPath, [BIN, ...args], {cwd: dir, encoding: 'utf8', timeout: 30_000, env: {...process.env, WITNESS_LICENSE_FILE: '', WITNESS_LICENSE_PUBLIC_KEY: '', WITNESS_LICENSE_PUBLIC_KEYS: ''}});
  if (r.error) throw r.error;
  return {code: r.status, stderr: r.stderr};
}

test('a Pro scan with a cross-origin claim check is told it needs cross-origin observation, not collision detection', async (t) => {
  const {dir, args} = await setup(t, 'pro');
  const truth = path.join(dir, 'truth.json');
  await fs.writeFile(truth, JSON.stringify({schema: 'witness-business-truth.v1', checks: [{id: 'balance', title: 'Balance shown is the billing balance', severity: 'high', personas: ['guest'], when: {pathPattern: '^/$'},
    browser: {successPattern: 'Balance (?<amount>\\d+)'},
    api: {method: 'GET', path: 'https://billing.example.test/v1/balance', expectStatus: 200, observation: {mode: 'cross-origin', allowedOrigins: ['https://billing.example.test']}},
    state: {assertions: [{path: 'balance', equalsClaim: 'amount'}]}}]}));
  const r = witness(dir, ['scan', '--url', 'http://127.0.0.1:9/', '--personas', 'guest', '--truth', truth, '--output', path.join(dir, 'run'), ...args]);
  assert.equal(r.code, 13, r.stderr);
  assert.match(r.stderr, /Cross-origin observation is exclusive to the Enterprise Shield plan/);
  assert.doesNotMatch(r.stderr, /Collision detection/);
});

test('a Free licence asking for a deep case is told its plan has no Deep Behavioral Intelligence', async (t) => {
  const {dir, args} = await setup(t, 'free');
  const r = witness(dir, ['deep', 'case', '--historical-window', 'window.json', '--counterfactual-execution', 'execution.json', ...args]);
  assert.equal(r.code, 13, r.stderr);
  assert.match(r.stderr, /The selected plan does not include Deep Behavioral Intelligence/);
  assert.doesNotMatch(r.stderr, /Collision detection/);
});
