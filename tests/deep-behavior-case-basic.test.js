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
  behaviorDigest,
  normalizeBehaviorTimeline
} from '../src/deep-behavioral.js';
import { createLicenseSigningBytes } from '../src/license.js';
import { PLAN_FEATURES } from '../src/entitlements.js';
import { buildDeepBehaviorCase } from '../src/deep-behavior-case.js';

// These tests sign licenses with keys they generate, which only development mode accepts.
process.env.WITNESS_UNLICENSED_DEV = '1';

// Pro (commercialDepth 'basic') deep cases must not claim more evidence than the
// full path would: failed executions, unchanged interventions, tampered digests
// and already-invalid initial states are not intervention-supported.

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_URL = 'https://github.com/ahmedfayedesmail-ui/witness-engine';

const baselineEvents = normalizeBehaviorTimeline([
  {
    id: 'e1', sequence: 1, kind: 'order-created', actor: 'system', source: 'fixture',
    name: 'create-order', beforeState: 'S0', afterState: 'S1',
    semantics: { safeForReplay: true, sideEffect: 'read-only' }, evidenceRefs: ['e1']
  }
]);

const counterfactualEvents = normalizeBehaviorTimeline([
  baselineEvents[0],
  {
    id: 'e3', sequence: 2, kind: 'payment-paid', actor: 'system', source: 'fixture',
    name: 'payment-webhook', beforeState: 'S1', afterState: 'Sbad',
    semantics: { safeForReplay: true, sideEffect: 'read-only' }, evidenceRefs: ['e3']
  }
]);

const invariant = {
  id: 'paid-order-must-not-be-pending',
  type: 'forbidden-state',
  forbiddenState: { 'order.status': 'pending', 'payment.status': 'paid' }
};

const badState = { order: { status: 'pending' }, payment: { status: 'paid' } };

function makeHistoricalWindow() {
  return {
    schema: 'witness-historical-replay-window.v1',
    status: 'historical-transition-localized',
    causal: false,
    causalClaim: 'historical-correlation-only',
    planId: 'hist-window:basic',
    transition: { changed: true, behaviorChanged: true, stateChanged: true, evidenceSufficient: true },
    evidenceRefs: ['hist:good', 'hist:bad'],
    fingerprint: 'hist-fingerprint'
  };
}

function makeExecution(overrides = {}) {
  const variant = overrides.counterfactualEvents || counterfactualEvents;
  return {
    schema: 'witness-counterfactual-execution.v1',
    execution: 'completed',
    valid: true,
    planId: 'cf-plan:basic',
    intervention: { type: 'delay-event', eventId: 'e3', delayMs: 1000, bounded: true, safe: true, production: false },
    baselineDigest: behaviorDigest(baselineEvents),
    counterfactualDigest: behaviorDigest(variant),
    baselineEvents,
    counterfactualEvents: variant,
    stateSnapshots: [
      { eventId: 'e1', state: { order: { status: 'confirmed' }, payment: { status: 'pending' } }, evidenceRefs: ['state:e1'] },
      { eventId: 'e3', state: badState, evidenceRefs: ['state:e3'] }
    ],
    executorEvidenceRefs: ['cf:execution'],
    ...overrides
  };
}

function basicCase(counterfactualExecution, initialState = {}) {
  return buildDeepBehaviorCase({
    historicalWindow: makeHistoricalWindow(),
    counterfactualExecution,
    invariant,
    initialState,
    commercialDepth: 'basic'
  });
}

test('basic deep case keeps intervention-supported for a changed, completed counterfactual', () => {
  const result = basicCase(makeExecution());
  assert.equal(result.status, 'evidence-aligned');
  assert.equal(result.causal, false);
  assert.equal(result.causalClaim, 'intervention-supported');
  assert.equal(result.reachability.summary.reachableInvalidStates, 1);
});

test('basic deep case downgrades an intervention that changed nothing to observed', () => {
  const result = basicCase(makeExecution({ counterfactualEvents: baselineEvents }));
  assert.equal(result.status, 'evidence-aligned');
  assert.equal(result.causal, false);
  assert.equal(result.causalClaim, 'observed');
});

test('basic deep case blocks failed or invalid counterfactual executions', () => {
  for (const overrides of [{ execution: 'failed' }, { valid: false }, { execution: 'failed', valid: false }]) {
    const result = basicCase(makeExecution(overrides));
    assert.equal(result.status, 'blocked');
    assert.equal(result.reason, 'INVALID_COUNTERFACTUAL_EXECUTION');
    assert.equal(result.causalClaim, 'historical-correlation-only');
  }
});

test('basic deep case blocks missing timelines and digests that do not match them', () => {
  const missing = basicCase(makeExecution({ baselineEvents: [] }));
  assert.equal(missing.status, 'blocked');
  assert.equal(missing.reason, 'COUNTERFACTUAL_TIMELINE_MISSING');

  const tampered = basicCase(makeExecution({ counterfactualDigest: 'not-the-digest' }));
  assert.equal(tampered.status, 'blocked');
  assert.equal(tampered.reason, 'CURRENT_EXECUTION_DIGEST_MISMATCH');
});

test('basic deep case does not count an already-invalid initial state as reached', () => {
  const result = basicCase(makeExecution(), badState);
  assert.equal(result.status, 'blocked');
  assert.equal(result.reason, 'INITIAL_STATE_ALREADY_INVALID');
  assert.equal(result.causalClaim, 'historical-correlation-only');
});

test('witness deep case with a Pro license applies the basic-depth checks end to end', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-deep-basic-'));
  try {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    const now = Date.now();
    const payload = {
      licenseId: 'lic_deep_case_basic', customerId: 'customer_deep_case_basic', plan: 'pro', repoUrl: REPO_URL,
      issuedAt: new Date(now - 60_000).toISOString(), notBefore: new Date(now - 60_000).toISOString(),
      expiresAt: new Date(now + 30 * 86_400_000).toISOString(), features: [...PLAN_FEATURES.pro], status: 'active'
    };
    const license = { schema: 'witness-license.v1', kid: 'deep-case-basic-test', payload, signature: '' };
    license.signature = crypto.sign(null, createLicenseSigningBytes(license), privateKey).toString('base64url');

    const files = {
      license: path.join(dir, 'license.json'),
      publicKey: path.join(dir, 'public.pem'),
      historicalWindow: path.join(dir, 'historical.json'),
      unchanged: path.join(dir, 'unchanged.json'),
      failed: path.join(dir, 'failed.json'),
      invariant: path.join(dir, 'invariant.json')
    };
    await fs.writeFile(files.license, JSON.stringify(license));
    await fs.writeFile(files.publicKey, publicKey.export({ type: 'spki', format: 'pem' }));
    await fs.writeFile(files.historicalWindow, JSON.stringify(makeHistoricalWindow()));
    await fs.writeFile(files.unchanged, JSON.stringify(makeExecution({ counterfactualEvents: baselineEvents })));
    await fs.writeFile(files.failed, JSON.stringify(makeExecution({ execution: 'failed', valid: false })));
    await fs.writeFile(files.invariant, JSON.stringify(invariant));

    const run = (executionFile, output) => execFileAsync(process.execPath, [
      path.join(ROOT, 'bin/witness.js'), 'deep', 'case',
      '--license', files.license, '--license-public-key', files.publicKey, '--repo-url', REPO_URL,
      '--historical-window', files.historicalWindow, '--counterfactual-execution', executionFile,
      '--invariant', files.invariant, '--output', output
    ], { cwd: ROOT });

    const unchangedOutput = path.join(dir, 'unchanged-case.json');
    await run(files.unchanged, unchangedOutput);
    const unchanged = JSON.parse(await fs.readFile(unchangedOutput, 'utf8'));
    assert.equal(unchanged.causalClaim, 'observed');
    assert.equal(unchanged.causal, false);

    const failedOutput = path.join(dir, 'failed-case.json');
    await assert.rejects(run(files.failed, failedOutput), error => error.code === 12);
    const failed = JSON.parse(await fs.readFile(failedOutput, 'utf8'));
    assert.equal(failed.status, 'blocked');
    assert.equal(failed.reason, 'INVALID_COUNTERFACTUAL_EXECUTION');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
