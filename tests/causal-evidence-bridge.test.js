import test from 'node:test';
import assert from 'node:assert/strict';

import { behaviorDigest, normalizeBehaviorTimeline } from '../src/deep-behavioral.js';
import { buildCausalEvidenceBridge, CAUSAL_EVIDENCE_BRIDGE_SCHEMA } from '../src/causal-evidence-bridge.js';

const goodEvents = normalizeBehaviorTimeline([
  {
    id: 'good-1',
    sequence: 1,
    kind: 'order-created',
    name: 'create-order',
    afterState: 'confirmed'
  }
]);

const badEvents = normalizeBehaviorTimeline([
  {
    id: 'bad-1',
    sequence: 1,
    kind: 'order-created',
    name: 'create-order',
    afterState: 'pending'
  },
  {
    id: 'bad-2',
    sequence: 2,
    kind: 'payment-paid',
    name: 'payment-webhook',
    afterState: 'paid-pending'
  }
]);

const goodDigest = behaviorDigest(goodEvents);
const badDigest = behaviorDigest(badEvents);

function makeWindow() {
  return {
    schema: 'witness-historical-replay-window.v1',
    status: 'historical-transition-localized',
    planId: 'hist-window:test',
    causal: false,
    causalClaim: 'historical-correlation-only',
    transition: {
      changed: true,
      behaviorChanged: true,
      stateChanged: true,
      evidenceSufficient: true,
      localization: {
        status: 'localized-known-bad-reproduction',
        revision: 'badsha',
        causal: false,
        causalClaim: 'historical-correlation-only'
      }
    },
    records: [
      {
        replayId: 'hist:good',
        revision: 'goodsha',
        historyIndex: 2,
        role: 'last-known-good',
        observedBehaviorDigest: goodDigest,
        evidenceRefs: ['hist:good']
      },
      {
        replayId: 'hist:mid',
        revision: 'midsha',
        historyIndex: 1,
        role: 'between-known-window',
        observedBehaviorDigest: badDigest,
        evidenceRefs: ['hist:mid']
      },
      {
        replayId: 'hist:bad',
        revision: 'badsha',
        historyIndex: 0,
        role: 'first-known-bad',
        observedBehaviorDigest: badDigest,
        evidenceRefs: ['hist:bad']
      }
    ],
    evidenceRefs: ['hist:good', 'hist:mid', 'hist:bad']
  };
}

function makeExecution() {
  return {
    schema: 'witness-counterfactual-execution.v1',
    execution: 'completed',
    valid: true,
    intervention: {
      type: 'delay-event',
      eventId: 'good-1',
      delayMs: 1000,
      bounded: true,
      safe: true
    },
    baselineDigest: goodDigest,
    counterfactualDigest: badDigest,
    baselineEvents: goodEvents,
    counterfactualEvents: badEvents,
    executorEvidenceRefs: ['cf:execution']
  };
}

test('causal evidence bridge aligns historical good/bad fingerprints and stays non-causal while awaiting independent replay', () => {
  const result = buildCausalEvidenceBridge({
    historicalWindow: makeWindow(),
    counterfactualExecution: makeExecution()
  });

  assert.equal(result.schema, CAUSAL_EVIDENCE_BRIDGE_SCHEMA);
  assert.equal(result.status, 'awaiting-independent-replay');
  assert.equal(result.causal, false);
  assert.equal(result.causalClaim, 'historical-correlation-only');
  assert.equal(result.historicalAlignment.aligned, true);
  assert.equal(result.historicalAlignment.baselineMatchesHistoricalGood, true);
  assert.equal(result.historicalAlignment.counterfactualMatchesHistoricalBad, true);
  assert.equal(result.proofReadiness.interventionSupported, true);
  assert.equal(result.proofReadiness.historicalAligned, true);
  assert.equal(result.proofReadiness.independentReplayAligned, false);
  assert.equal(result.proofReadiness.replayProvenReady, false);
  assert.equal(result.recommendedNextProofLevel, 'intervention-supported-only');
  assert.ok(result.evidenceRefs.includes('cf:execution'));
  assert.ok(result.fingerprint.match(/^[a-f0-9]{64}$/));
});

test('causal evidence bridge opens replay-proof readiness only when independent replay is aligned', () => {
  const execution = makeExecution();
  const replayEvidence = {
    status: 'reproduced',
    independent: true,
    baselineEvents: goodEvents,
    counterfactualEvents: badEvents,
    evidenceRefs: ['cf:independent-replay'],
    minimizedInvalid: false
  };

  const result = buildCausalEvidenceBridge({
    historicalWindow: makeWindow(),
    counterfactualExecution: execution,
    replayEvidence
  });

  assert.equal(result.status, 'replay-proof-inputs-aligned');
  assert.equal(result.proofReadiness.replayProvenReady, true);
  assert.equal(result.proofReadiness.fullCausalProofReady, false);
  assert.equal(result.recommendedNextProofLevel, 'replay-proven-ready');
  assert.equal(result.independentReplay.aligned, true);
  assert.deepEqual(result.independentReplay.evidenceRefs, ['cf:independent-replay']);
  assert.equal(result.causal, false);
});

test('causal evidence bridge reports full-proof readiness only with invalid-state evidence and minimized independent replay', () => {
  const result = buildCausalEvidenceBridge({
    historicalWindow: makeWindow(),
    counterfactualExecution: makeExecution(),
    replayEvidence: {
      status: 'reproduced',
      independent: true,
      baselineEvents: goodEvents,
      counterfactualEvents: badEvents,
      minimizedInvalid: true,
      evidenceRefs: ['cf:independent-replay']
    },
    invalidStateEvidence: {
      status: 'reached',
      invariantId: 'paid-order-must-not-be-pending',
      stateDigest: 'state-bad-digest',
      evidenceRefs: ['cf:invalid-state']
    }
  });

  assert.equal(result.status, 'full-proof-inputs-aligned');
  assert.equal(result.proofReadiness.replayProvenReady, true);
  assert.equal(result.proofReadiness.invalidStateEvidencePresent, true);
  assert.equal(result.proofReadiness.fullCausalProofReady, true);
  assert.equal(result.recommendedNextProofLevel, 'full-causal-proof-ready');
  assert.equal(result.causal, false);
  assert.equal(result.causalClaim, 'historical-correlation-only');
});

test('causal evidence bridge fails closed on historical/current digest mismatch or unsafe intervention', () => {
  const mismatch = buildCausalEvidenceBridge({
    historicalWindow: makeWindow(),
    counterfactualExecution: {
      ...makeExecution(),
      counterfactualEvents: goodEvents,
      counterfactualDigest: goodDigest
    }
  });
  assert.equal(mismatch.status, 'alignment-mismatch');
  assert.equal(mismatch.historicalAlignment.counterfactualMatchesHistoricalBad, false);
  assert.equal(mismatch.proofReadiness.replayProvenReady, false);

  const unsafe = buildCausalEvidenceBridge({
    historicalWindow: makeWindow(),
    counterfactualExecution: {
      ...makeExecution(),
      intervention: {
        ...makeExecution().intervention,
        safe: false
      }
    },
    replayEvidence: {
      status: 'reproduced',
      independent: true,
      baselineEvents: goodEvents,
      counterfactualEvents: badEvents,
      evidenceRefs: ['cf:independent-replay']
    }
  });
  assert.equal(unsafe.proofReadiness.boundedSafeIntervention, false);
  assert.equal(unsafe.proofReadiness.replayProvenReady, false);
  assert.equal(unsafe.causal, false);
});
