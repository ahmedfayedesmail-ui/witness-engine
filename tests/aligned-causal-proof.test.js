import test from 'node:test';
import assert from 'node:assert/strict';

import { behaviorDigest, normalizeBehaviorTimeline } from '../src/deep-behavioral.js';
import { buildAlignedCausalProof, ALIGNED_CAUSAL_PROOF_SCHEMA } from '../src/aligned-causal-proof.js';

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
  },
  {
    id: 'e2',
    sequence: 2,
    kind: 'order-confirmed',
    actor: 'system',
    source: 'fixture',
    name: 'confirm-order',
    beforeState: 'S1',
    afterState: 'S2',
    semantics: { safeForReplay: true, sideEffect: 'read-only' },
    evidenceRefs: ['e2']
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

function makeWindow() {
  return {
    schema: 'witness-historical-replay-window.v1',
    status: 'historical-transition-localized',
    causal: false,
    causalClaim: 'historical-correlation-only',
    planId: 'hist-window:integration',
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
    evidenceRefs: ['hist:good', 'hist:bad']
  };
}

function makeExecution() {
  return {
    schema: 'witness-counterfactual-execution.v1',
    execution: 'completed',
    valid: true,
    intervention: {
      type: 'delay-event',
      eventId: 'e2',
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

const invariant = {
  id: 'paid-order-must-not-be-pending',
  type: 'forbidden-state',
  forbiddenState: {
    'order.status': 'pending',
    'payment.status': 'paid'
  }
};

const initialState = {
  order: { status: 'draft' },
  payment: { status: 'pending' }
};

test('aligned causal proof handoff produces a verifier-backed full causal proof only when all aligned evidence is present', () => {
  const execution = makeExecution();
  const minimizedEvents = counterfactualEvents.filter(event => event.id === 'e3');

  const result = buildAlignedCausalProof({
    historicalWindow: makeWindow(),
    counterfactualExecution: execution,
    replayEvidence: {
      status: 'reproduced',
      independent: true,
      baselineEvents,
      counterfactualEvents,
      minimizedEvents,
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
    initialState,
    minimizeReplay: events => events.some(event => event.id === 'e3')
  });

  assert.equal(result.schema, ALIGNED_CAUSAL_PROOF_SCHEMA);
  assert.equal(result.status, 'verified');
  assert.equal(result.verification.valid, true);
  assert.equal(result.proof.claim.level, 'full-causal-proof');
  assert.equal(result.proof.claim.canUseWordCause, true);
  assert.equal(result.bridge.proofReadiness.fullCausalProofReady, true);
  assert.equal(result.causal, true);
  assert.equal(result.causalClaim, 'full-causal-proof');
  assert.equal(result.proof.replay.independent, true);
  assert.equal(result.proof.replay.minimizedInvalid, true);
  assert.equal(result.proof.invalidState.invariantId, invariant.id);
});

test('aligned causal proof handoff verifies replay-proven evidence without inventing full causal proof', () => {
  const result = buildAlignedCausalProof({
    historicalWindow: makeWindow(),
    counterfactualExecution: makeExecution(),
    replayEvidence: {
      status: 'reproduced',
      independent: true,
      baselineEvents,
      counterfactualEvents,
      minimizedEvents: counterfactualEvents.slice(-1),
      minimizedInvalid: true,
      evidenceRefs: ['cf:independent-replay']
    },
    invariant: {
      id: 'never-observed-in-test-fixture',
      type: 'forbidden-state',
      forbiddenState: {
        'order.status': 'cancelled'
      }
    },
    initialState: {
      order: { status: 'draft' },
      payment: { status: 'pending' }
    },
    minimizeReplay: events => events.length > 0
  });

  assert.equal(result.schema, ALIGNED_CAUSAL_PROOF_SCHEMA);
  assert.equal(result.status, 'verified');
  assert.equal(result.verification.valid, true);
  assert.equal(result.proof.claim.level, 'replay-proven');
  assert.equal(result.proof.claim.canUseWordCause, true);
  assert.equal(result.bridge.proofReadiness.replayProvenReady, true);
  assert.equal(result.bridge.proofReadiness.fullCausalProofReady, false);
  assert.equal(result.causal, true);
  assert.equal(result.causalClaim, 'replay-proven');
});

test('aligned causal proof handoff refuses replay-proof promotion when historical alignment is absent', () => {
  const execution = makeExecution();
  const noHistory = {
    ...makeWindow(),
    transition: {
      changed: false,
      behaviorChanged: false,
      stateChanged: false,
      evidenceSufficient: false
    },
    records: [
      {
        ...makeWindow().records[0],
        observedBehaviorDigest: 'different'
      },
      {
        ...makeWindow().records[1],
        observedBehaviorDigest: 'different-bad'
      }
    ]
  };

  const result = buildAlignedCausalProof({
    historicalWindow: noHistory,
    counterfactualExecution: execution,
    replayEvidence: {
      status: 'reproduced',
      independent: true,
      baselineEvents,
      counterfactualEvents,
      minimizedEvents: counterfactualEvents,
      minimizedInvalid: true,
      invariantId: invariant.id,
      evidenceRefs: ['cf:independent-replay']
    },
    invariant,
    initialState,
    minimizeReplay: () => true
  });

  assert.equal(result.schema, ALIGNED_CAUSAL_PROOF_SCHEMA);
  assert.equal(result.status, 'blocked');
  assert.equal(result.reason, 'REPLAY_PROOF_ALIGNMENT_REQUIRED');
  assert.equal(result.causal, false);
});

test('aligned causal proof handoff refuses unsafe or mismatched replay evidence before proof verification', () => {
  const unsafe = buildAlignedCausalProof({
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
      baselineEvents,
      counterfactualEvents,
      minimizedEvents: counterfactualEvents,
      minimizedInvalid: true,
      invariantId: invariant.id,
      evidenceRefs: ['cf:independent-replay']
    },
    invariant,
    initialState
  });

  assert.equal(unsafe.status, 'blocked');
  assert.equal(unsafe.reason, 'REPLAY_PROOF_ALIGNMENT_REQUIRED');
  assert.equal(unsafe.causal, false);

  const mismatched = buildAlignedCausalProof({
    historicalWindow: makeWindow(),
    counterfactualExecution: {
      ...makeExecution(),
      counterfactualDigest: baselineDigest
    },
    replayEvidence: {
      status: 'reproduced',
      independent: true,
      baselineEvents,
      counterfactualEvents,
      evidenceRefs: ['cf:independent-replay']
    },
    invariant,
    initialState
  });

  assert.equal(mismatched.status, 'blocked');
  assert.equal(mismatched.reason, 'REPLAY_PROOF_ALIGNMENT_REQUIRED');
  assert.equal(mismatched.causal, false);
});

test('aligned causal proof handoff does not invent a proof from an incomplete independent replay', () => {
  const result = buildAlignedCausalProof({
    historicalWindow: makeWindow(),
    counterfactualExecution: makeExecution(),
    replayEvidence: {
      status: 'observed',
      independent: false,
      evidenceRefs: ['cf:non-independent']
    },
    invariant,
    initialState
  });

  assert.equal(result.status, 'blocked');
  assert.equal(result.reason, 'REPLAY_PROOF_ALIGNMENT_REQUIRED');
  assert.equal(result.bridge.proofReadiness.replayProvenReady, false);
  assert.equal(result.causal, false);
});
