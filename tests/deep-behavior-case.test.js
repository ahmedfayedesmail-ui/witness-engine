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
import {
  buildDeepBehaviorCase,
  buildDeepBehaviorCaseFromFiles,
  DEEP_BEHAVIOR_CASE_SCHEMA
} from '../src/deep-behavior-case.js';

// These tests sign licenses with keys they generate, which only development mode accepts.
process.env.WITNESS_UNLICENSED_DEV = '1';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function signedEnterpriseLicense(privateKey) {
  // Issued now, not on a fixed date: license verification checks expiry against the real clock.
  const now = new Date();
  const payload = {
    licenseId: 'lic_deep_case_cli_contract',
    customerId: 'customer_deep_case_cli_contract',
    plan: 'enterprise-shield',
    repoUrl: 'https://github.com/ahmedfayedesmail-ui/witness-engine',
    issuedAt: new Date(now.getTime() - 60_000).toISOString(),
    notBefore: new Date(now.getTime() - 60_000).toISOString(),
    expiresAt: new Date(now.getTime() + 30 * 86_400_000).toISOString(),
    features: [...PLAN_FEATURES['enterprise-shield']],
    status: 'active'
  };
  const envelope = {schema: 'witness-license.v1', kid: 'deep-case-cli-test', payload, signature: ''};
  envelope.signature = crypto.sign(null, createLicenseSigningBytes(envelope), privateKey).toString('base64url');
  return envelope;
}

const baselineEvents = normalizeBehaviorTimeline([
  {
    id: 'e1',
    sequence: 1,
    kind: 'order-created',
    actor: 'system',
    source: 'fixture',
    name: 'create-order',
    beforeState: 'S0',
    afterState: 'S1',
    semantics: { safeForReplay: true, sideEffect: 'read-only' },
    evidenceRefs: ['e1']
  }
]);

const counterfactualEvents = normalizeBehaviorTimeline([
  baselineEvents[0],
  {
    id: 'e3',
    sequence: 2,
    kind: 'payment-paid',
    actor: 'system',
    source: 'fixture',
    name: 'payment-webhook',
    beforeState: 'S1',
    afterState: 'Sbad',
    semantics: { safeForReplay: true, sideEffect: 'read-only' },
    evidenceRefs: ['e3']
  }
]);

const baselineDigest = behaviorDigest(baselineEvents);
const counterfactualDigest = behaviorDigest(counterfactualEvents);

const invariant = {
  id: 'paid-order-must-not-be-pending',
  type: 'forbidden-state',
  forbiddenState: {
    'order.status': 'pending',
    'payment.status': 'paid'
  }
};

function makeHistoricalWindow() {
  return {
    schema: 'witness-historical-replay-window.v1',
    status: 'historical-transition-localized',
    causal: false,
    causalClaim: 'historical-correlation-only',
    planId: 'hist-window:case',
    transition: {
      changed: true,
      behaviorChanged: true,
      stateChanged: true,
      evidenceSufficient: true
    },
    anchors: {
      lastKnownGood: {
        replayId: 'hist:good',
        revision: 'goodsha',
        historyIndex: 1
      },
      firstKnownBad: {
        replayId: 'hist:bad',
        revision: 'badsha',
        historyIndex: 0
      }
    },
    records: [
      {
        replayId: 'hist:good',
        revision: 'goodsha',
        historyIndex: 1,
        role: 'last-known-good',
        observedBehaviorDigest: baselineDigest,
        evidenceRefs: ['hist:good']
      },
      {
        replayId: 'hist:bad',
        revision: 'badsha',
        historyIndex: 0,
        role: 'first-known-bad',
        observedBehaviorDigest: counterfactualDigest,
        evidenceRefs: ['hist:bad']
      }
    ],
    evidenceRefs: ['hist:good', 'hist:bad'],
    fingerprint: behaviorDigest({ goodsha: baselineDigest, badsha: counterfactualDigest })
  };
}

function makeExecution() {
  return {
    schema: 'witness-counterfactual-execution.v1',
    execution: 'completed',
    valid: true,
    planId: 'cf-plan:case',
    planLimits: {
      maxBranches: 4,
      maxDepth: 2,
      maxInterventionsPerBranch: 1,
      budgetExhausted: false,
      exhaustiveWithinBounds: true
    },
    intervention: {
      type: 'delay-event',
      eventId: 'e3',
      delayMs: 1000,
      bounded: true,
      safe: true,
      production: false
    },
    baselineDigest,
    counterfactualDigest,
    baselineEvents,
    counterfactualEvents,
    stateSnapshots: [
      {
        eventId: 'e1',
        state: {
          order: { status: 'confirmed' },
          payment: { status: 'pending' }
        },
        evidenceRefs: ['state:e1']
      },
      {
        eventId: 'e3',
        state: {
          order: { status: 'pending' },
          payment: { status: 'paid' }
        },
        evidenceRefs: ['state:e3']
      }
    ],
    executorEvidenceRefs: ['cf:execution']
  };
}

test('deep behavior case fails closed when required historical/counterfactual evidence is missing', () => {
  const result = buildDeepBehaviorCase({});
  assert.equal(result.schema, DEEP_BEHAVIOR_CASE_SCHEMA);
  assert.equal(result.status, 'blocked');
  assert.equal(result.reason, 'HISTORICAL_WINDOW_REQUIRED');
  assert.equal(result.causal, false);
  assert.equal(result.causalClaim, 'historical-correlation-only');
});

test('deep behavior case records aligned evidence without inventing a causal proof', () => {
  const result = buildDeepBehaviorCase({
    historicalWindow: makeHistoricalWindow(),
    counterfactualExecution: makeExecution()
  });

  assert.equal(result.schema, DEEP_BEHAVIOR_CASE_SCHEMA);
  assert.equal(result.status, 'evidence-incomplete');
  assert.equal(result.causal, false);
  assert.equal(result.causalClaim, 'historical-correlation-only');
  assert.equal(result.bridge.schema, 'witness-causal-evidence-bridge.v1');
  assert.equal(result.proof, null);
  assert.ok(result.fingerprint.match(/^[a-f0-9]{64}$/));
  assert.match(result.nextAction, /missing|inconsistent|evidence/i);
});

test('deep behavior case promotes only a verifier-backed full causal proof', () => {
  const result = buildDeepBehaviorCase({
    historicalWindow: makeHistoricalWindow(),
    counterfactualExecution: makeExecution(),
    replayEvidence: {
      status: 'reproduced',
      independent: true,
      baselineEvents,
      counterfactualEvents,
      minimizedEvents: counterfactualEvents.slice(-1),
      minimizedInvalid: true,
      invariantId: invariant.id,
      evidenceRefs: ['cf:independent-replay']
    },
    invalidStateEvidence: {
      status: 'reached',
      invariantId: invariant.id,
      stateDigest: behaviorDigest({
        order: { status: 'pending' },
        payment: { status: 'paid' }
      }),
      evidenceRefs: ['state:e3']
    },
    invariant,
    initialState: {
      order: { status: 'draft' },
      payment: { status: 'pending' }
    }
  });

  assert.equal(result.schema, DEEP_BEHAVIOR_CASE_SCHEMA);
  assert.equal(result.status, 'full-causal-proof-verified');
  assert.equal(result.causal, true);
  assert.equal(result.causalClaim, 'full-causal-proof');
  assert.equal(result.proof.claim.level, 'full-causal-proof');
  assert.equal(result.verification.valid, true);
  assert.equal(result.counterfactual.planId, 'cf-plan:case');
  assert.equal(result.counterfactual.planLimits.maxDepth, 2);
  assert.ok(result.evidenceRefs.includes('cf:independent-replay'));
  assert.match(result.fingerprint, /^[a-f0-9]{64}$/);
});

test('deep behavior case file loader resolves JSON inputs deterministically', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-deep-case-'));
  try {
    const files = {
      historicalWindow: path.join(dir, 'historical-window.json'),
      counterfactualExecution: path.join(dir, 'counterfactual-execution.json'),
      replayEvidence: path.join(dir, 'replay-evidence.json')
    };

    await fs.writeFile(files.historicalWindow, JSON.stringify(makeHistoricalWindow()));
    await fs.writeFile(files.counterfactualExecution, JSON.stringify(makeExecution()));
    await fs.writeFile(files.replayEvidence, JSON.stringify({
      status: 'observed',
      independent: false,
      evidenceRefs: ['cf:incomplete']
    }));

    const result = await buildDeepBehaviorCaseFromFiles({
      historicalWindowFile: files.historicalWindow,
      counterfactualExecutionFile: files.counterfactualExecution,
      replayEvidenceFile: files.replayEvidence
    });

    assert.equal(result.schema, DEEP_BEHAVIOR_CASE_SCHEMA);
    assert.equal(result.status, 'evidence-incomplete');
    assert.equal(result.inputs[0].present, true);
    assert.equal(result.inputs[1].present, true);
    assert.equal(result.inputs[2].present, true);
    assert.match(result.inputs[0].file, /historical-window\.json$/);
    assert.match(result.inputs[0].digest, /^[a-f0-9]{64}$/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});


test('deep behavior case rejects minimized replay evidence that references a foreign event', () => {
  const result = buildDeepBehaviorCase({
    historicalWindow: makeHistoricalWindow(),
    counterfactualExecution: makeExecution(),
    replayEvidence: {
      status: 'reproduced',
      independent: true,
      baselineEvents,
      counterfactualEvents,
      minimizedEvents: [{id: 'foreign-event'}],
      minimizedInvalid: true,
      invariantId: invariant.id,
      evidenceRefs: ['cf:independent-replay']
    },
    invalidStateEvidence: {
      status: 'reached',
      invariantId: invariant.id,
      stateDigest: behaviorDigest({
        order: {status: 'pending'},
        payment: {status: 'paid'}
      }),
      evidenceRefs: ['state:e3']
    },
    invariant,
    initialState: {
      order: {status: 'draft'},
      payment: {status: 'pending'}
    }
  });

  assert.equal(result.status, 'evidence-incomplete');
  assert.equal(result.causal, false);
  assert.equal(result.proofPipeline?.status, 'blocked');
  assert.equal(result.proofPipeline?.reason, 'MINIMIZED_REPLAY_EVENT_NOT_IN_EXECUTION');
});

test('deep behavior case CLI is repeatable and can emit verifier-backed E5 from serialized evidence', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-deep-case-cli-'));
  try {
    const files = {
      historicalWindow: path.join(dir, 'historical-window.json'),
      counterfactualExecution: path.join(dir, 'counterfactual-execution.json'),
      replayEvidence: path.join(dir, 'replay-evidence.json'),
      invalidStateEvidence: path.join(dir, 'invalid-state.json'),
      invariant: path.join(dir, 'invariant.json'),
      initialState: path.join(dir, 'initial-state.json'),
      license: path.join(dir, 'license.json'),
      publicKey: path.join(dir, 'public.pem')
    };
    const replayEvidence = {
      status: 'reproduced',
      independent: true,
      baselineEvents,
      counterfactualEvents,
      minimizedEvents: counterfactualEvents.slice(-1),
      minimizedInvalid: true,
      invariantId: invariant.id,
      evidenceRefs: ['cf:independent-replay']
    };
    const invalidStateEvidence = {
      status: 'reached',
      invariantId: invariant.id,
      stateDigest: behaviorDigest({
        order: {status: 'pending'},
        payment: {status: 'paid'}
      }),
      evidenceRefs: ['state:e3']
    };
    const initialState = {
      order: {status: 'draft'},
      payment: {status: 'pending'}
    };
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    const license = signedEnterpriseLicense(privateKey);
    await fs.writeFile(files.license, JSON.stringify(license));
    await fs.writeFile(files.publicKey, publicKey.export({type:'spki',format:'pem'}));
    await fs.writeFile(files.historicalWindow, JSON.stringify(makeHistoricalWindow()));
    await fs.writeFile(files.counterfactualExecution, JSON.stringify(makeExecution()));
    await fs.writeFile(files.replayEvidence, JSON.stringify(replayEvidence));
    await fs.writeFile(files.invalidStateEvidence, JSON.stringify(invalidStateEvidence));
    await fs.writeFile(files.invariant, JSON.stringify(invariant));
    await fs.writeFile(files.initialState, JSON.stringify(initialState));

    const outputs = [];
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const output = path.join(dir, 'case-' + attempt + '.json');
      const {stdout} = await execFileAsync(process.execPath, [
        path.join(ROOT, 'bin/witness.js'),
        'deep',
        'case',
        '--license', files.license,
        '--license-public-key', files.publicKey,
        '--repo-url', 'https://github.com/ahmedfayedesmail-ui/witness-engine',
        '--historical-window', files.historicalWindow,
        '--counterfactual-execution', files.counterfactualExecution,
        '--replay-evidence', files.replayEvidence,
        '--invalid-state-evidence', files.invalidStateEvidence,
        '--invariant', files.invariant,
        '--initial-state', files.initialState,
        '--output', output
      ], {cwd: ROOT});
      const summary = JSON.parse(stdout);
      const artifact = JSON.parse(await fs.readFile(output, 'utf8'));
      outputs.push({summary, artifact});
    }

    for (const {summary, artifact} of outputs) {
      assert.equal(summary.status, 'full-causal-proof-verified');
      assert.equal(summary.causalClaim, 'full-causal-proof');
      assert.equal(artifact.verification.valid, true);
      assert.equal(artifact.proof.claim.level, 'full-causal-proof');
    }
    assert.equal(outputs[0].artifact.fingerprint, outputs[1].artifact.fingerprint);
    assert.equal(outputs[0].artifact.proof.proofHash, outputs[1].artifact.proof.proofHash);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});
