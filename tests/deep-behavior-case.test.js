import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  behaviorDigest,
  normalizeBehaviorTimeline
} from '../src/deep-behavioral.js';
import {
  buildDeepBehaviorCase,
  buildDeepBehaviorCaseFromFiles,
  DEEP_BEHAVIOR_CASE_SCHEMA
} from '../src/deep-behavior-case.js';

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
    },
    minimizeReplay: events => events.some(event => event.id === 'e3')
  });

  assert.equal(result.schema, DEEP_BEHAVIOR_CASE_SCHEMA);
  assert.equal(result.status, 'full-causal-proof-verified');
  assert.equal(result.causal, true);
  assert.equal(result.causalClaim, 'full-causal-proof');
  assert.equal(result.proof.claim.level, 'full-causal-proof');
  assert.equal(result.verification.valid, true);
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
