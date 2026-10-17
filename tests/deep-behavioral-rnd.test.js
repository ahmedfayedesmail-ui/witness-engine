import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { buildDeepBehaviorProof, buildDeepBehaviorProofFromExecution, verifyDeepBehaviorProof } from '../src/deep-behavior-proof.js';
import { getGitRevisionHistory } from '../src/repository.js';
import { buildDeepBehaviorScanSurface } from '../src/scanner.js';
import { areEventsCommutable, executeCounterfactualPlan, planCounterfactualExploration, validateIntervention, executeCounterfactualLab } from '../src/counterfactual-planner.js';
import { HISTORICAL_REPLAY_PLAN_SCHEMA, planHistoricalReplay } from '../src/historical-replay-planner.js';
import { HISTORICAL_REPLAY_EXECUTION_SCHEMA, executeHistoricalReplayPlan } from '../src/historical-replay-executor.js';
import { HISTORICAL_REPLAY_COMPARISON_SCHEMA, compareHistoricalReplay } from '../src/historical-replay-comparison.js';
import { HISTORICAL_REPLAY_PIPELINE_SCHEMA, runHistoricalReplayPipeline } from '../src/historical-replay-pipeline.js';
import {
  analyzeCounterfactual,
  behaviorDigest,
  buildBehavioralArchaeology,
  buildBehavioralArchaeologyFromMemory,
  buildBehaviorTimelineFromScan,
  deriveSequenceEdges,
  classifyCausalClaim,
  findFirstDivergence,
  findReachableInvalidStates,
  minimizePath,
  normalizeBehaviorTimeline
} from '../src/deep-behavioral.js';

const baseline = [
  { id: 'e1', sequence: 1, kind: 'order-created', name: 'create-order', beforeState: 'S0', afterState: 'S1', semantics: { orderStatus: 'draft' }, evidenceRefs: ['ev1'] },
  { id: 'e2', sequence: 2, kind: 'order-committed', name: 'commit-order', beforeState: 'S1', afterState: 'S2', semantics: { orderStatus: 'confirmed' }, evidenceRefs: ['ev2'] },
  { id: 'e3', sequence: 3, kind: 'payment-authorized', name: 'authorize-payment', beforeState: 'S2', afterState: 'S3', semantics: { paymentStatus: 'authorized' }, evidenceRefs: ['ev3'] },
  { id: 'e4', sequence: 4, kind: 'payment-webhook', name: 'payment-webhook', beforeState: 'S3', afterState: 'S4', semantics: { paymentStatus: 'paid', orderStatus: 'confirmed' }, evidenceRefs: ['ev4'] }
];

const counterfactual = [
  baseline[0],
  { id: 'e3b', sequence: 2, kind: 'payment-authorized', name: 'authorize-payment', beforeState: 'S1', afterState: 'S3b', semantics: { paymentStatus: 'authorized' }, evidenceRefs: ['ev3b'] },
  { id: 'e4b', sequence: 3, kind: 'payment-webhook', name: 'payment-webhook', beforeState: 'S3b', afterState: 'Sbad', semantics: { paymentStatus: 'paid', orderStatus: 'pending' }, evidenceRefs: ['ev4b'] },
  { id: 'e2b', sequence: 4, kind: 'order-committed', name: 'commit-order', beforeState: 'Sbad', afterState: 'Sfinal', semantics: { orderStatus: 'confirmed' }, evidenceRefs: ['ev2b'] }
];

test('Git archaeology history collection is bounded and returns deterministic revision records', async () => {
  const history = await getGitRevisionHistory(process.cwd(), { maxRevisions: 3 });
  assert.equal(history.length <= 3, true);
  for (const revision of history) {
    assert.match(revision.sha, /^[a-f0-9]{40}$/);
    assert.ok(revision.timestamp);
    assert.equal(typeof revision.message, 'string');
  }
});
test('scanner deep-behavior surface preserves scan transitions and exposes bounded analysis input without executing interventions', () => {
  const result = {
    pages: [{
      persona: 'customer',
      transitions: [{
        action: { kind: 'link-navigation', text: 'Checkout' },
        status: 'observed',
        before: { url: 'http://fixture.local/cart', textHash: 'aaa', state: 'neutral' },
        after: { url: 'http://fixture.local/checkout', textHash: 'bbb', state: 'neutral' },
        network: [{ method: 'GET', url: 'http://fixture.local/api/cart', status: 200, resourceType: 'xhr' }],
        evidenceRefs: ['ev1']
      }]
    }]
  };

  const surface = buildDeepBehaviorScanSurface(result);
  assert.equal(surface.schema, 'witness-deep-behavior-scan.v1');
  assert.equal(surface.summary.events, 3);
  assert.equal(surface.summary.sequenceEdges, 2);
  assert.deepEqual(surface.timeline.map(event => event.source), ['browser', 'network', 'state']);
  assert.equal(surface.counterfactualReady.interventionRequired, true);
  assert.equal(surface.counterfactualReady.executionNotRun, true);
  assert.equal(surface.counterfactualPlan.summary.planned, 0);
  assert.equal(surface.counterfactualPlan.summary.failClosed, true);
});

test('adapts existing WITNESS scan transitions into a deterministic event timeline', () => {
  const result = {
    pages: [{
      persona: 'customer',
      transitions: [{
        action: { kind: 'link-navigation', text: 'Checkout' },
        status: 'observed',
        before: { url: 'http://fixture.local/cart', textHash: 'aaa', state: 'neutral' },
        after: { url: 'http://fixture.local/checkout', textHash: 'bbb', state: 'neutral' },
        network: [{ method: 'GET', url: 'http://fixture.local/api/cart', status: 200, resourceType: 'xhr' }],
        evidenceRefs: ['ev1']
      }]
    }]
  };
  const timeline = buildBehaviorTimelineFromScan(result);
  assert.equal(timeline.length, 3);
  assert.equal(timeline[0].kind, 'interaction');
  assert.equal(timeline[1].kind, 'network-response');
  assert.equal(timeline[2].kind, 'state-transition');
  assert.equal(timeline[1].evidenceRefs[0], 'ev1');
  assert.equal(deriveSequenceEdges(timeline).length, 2);
});

test('normalizes and sorts behavior timelines deterministically', () => {
  const normalized = normalizeBehaviorTimeline([
    { sequence: 3, id: 'e3', kind: 'c' },
    { sequence: 1, id: 'e1', kind: 'a' },
    { sequence: 2, id: 'e2', kind: 'b' }
  ]);
  assert.deepEqual(normalized.map((event) => event.id), ['e1', 'e2', 'e3']);
});

test('detects the first divergence between baseline and counterfactual', () => {
  const divergence = findFirstDivergence(baseline, counterfactual);
  assert.equal(divergence.index, 1);
  assert.equal(divergence.baselineEventId, 'e2');
  assert.equal(divergence.variantEventId, 'e3b');
});

test('records intervention-supported counterfactual outcome change', () => {
  const result = analyzeCounterfactual({
    baseline,
    variant: counterfactual,
    intervention: { type: 'reorder', first: 'e2', second: 'e3' }
  });
  assert.equal(result.changedOutcome, true);
  assert.equal(result.causalSupport, true);
  assert.equal(result.evidenceLevel, 'intervention-supported');
  assert.notEqual(result.baselineDigest, result.counterfactualDigest);
});

test('finds a reached forbidden state from a recorded transition path', () => {
  const result = findReachableInvalidStates({
    initialState: { order: { status: 'draft', payment: 'unpaid' } },
    transitions: [
      { id: 't1', afterState: { order: { status: 'confirmed', payment: 'authorized' } }, evidenceRefs: ['ev1'] },
      { id: 't2', afterState: { order: { status: 'pending', payment: 'paid' } }, evidenceRefs: ['ev2'] }
    ],
    invariants: [
      {
        id: 'paid-order-must-not-be-pending',
        type: 'forbidden-state',
        forbiddenState: {
          'order.status': 'pending',
          'order.payment': 'paid'
        }
      }
    ]
  });
  assert.equal(result.summary.reachableInvalidStates, 1);
  assert.equal(result.reachableInvalidStates[0].classification, 'REACHED');
  assert.deepEqual(result.reachableInvalidStates[0].evidenceRefs, ['ev2']);
});

test('greedily minimizes a failing event path without claiming global minimality', () => {
  const events = ['A', 'B', 'C', 'D'];
  const result = minimizePath(events, (candidate) => candidate.includes('B') && candidate.includes('D'));
  assert.deepEqual(result.events, ['B', 'D']);
  assert.equal(result.minimality, 'bounded-greedy');
});

test('causal claim levels preserve uncertainty', () => {
  assert.equal(classifyCausalClaim({ observed: true }).canUseWordCause, false);
  assert.equal(classifyCausalClaim({ observed: true, repeated: true }).level, 'repeated');
  const interventionClaim = classifyCausalClaim({ observed: true, interventionChangedOutcome: true });
  assert.equal(interventionClaim.level, 'intervention-supported');
  assert.equal(interventionClaim.canUseWordCause, false);
  assert.equal(classifyCausalClaim({ fullProof: true }).level, 'full-causal-proof');
});

test('behavioral archaeology correlates persisted behavior fingerprints to Git revisions without claiming commit causality', () => {
  const memory = {
    schema: 'witness-memory.v1',
    runs: [
      {
        runId: 'run-good',
        repositoryHead: 'b2c3d4e5f6a7',
        behaviorDigest: 'behavior-good',
        stateSignature: 'state-good',
        findingCount: 0,
        gateStatus: 'PASS',
        riskBand: 'low',
        createdAt: '2026-10-02T00:00:00.000Z'
      },
      {
        runId: 'run-bad',
        repositoryHead: 'c3d4e5f6a7b8',
        behaviorDigest: 'behavior-bad',
        stateSignature: 'state-bad',
        findingCount: 1,
        gateStatus: 'FAIL',
        riskBand: 'high',
        createdAt: '2026-10-03T00:00:00.000Z'
      }
    ]
  };
  const result = buildBehavioralArchaeologyFromMemory({
    memory,
    gitHistory: [
      { sha: 'a1b2c3d4e5f6', message: 'baseline' },
      { sha: 'b2c3d4e5f6a7', message: 'known good behavior' },
      { sha: 'c3d4e5f6a7b8', message: 'known bad behavior' },
      { sha: 'd4e5f6a7b8c9', message: 'unobserved revision' }
    ]
  });

  assert.equal(result.firstKnownBadRevision, 'c3d4e5f6a7b8');
  assert.deepEqual(result.introductionWindow, {
    lastKnownGood: 'b2c3d4e5f6a7',
    firstKnownBad: 'c3d4e5f6a7b8'
  });
  assert.equal(result.knownBehaviorRevisions.length, 2);
  assert.equal(result.unknownBehaviorRevisions.length, 2);
  assert.equal(result.historicalCorrelation.revision, 'c3d4e5f6a7b8');
  assert.equal(result.historicalCorrelation.causal, false);
  assert.match(result.limitation, /not causal proof/i);
});

test('behavioral archaeology localizes a bounded introduction window without claiming causality', () => {
  const revisions = [
    { revision: 'a1', behaviorDigest: behaviorDigest({ state: 'good' }), bad: false },
    { revision: 'b2', behaviorDigest: behaviorDigest({ state: 'good', trace: 2 }), bad: false },
    { revision: 'c3', behaviorDigest: behaviorDigest({ state: 'bad', trace: 3 }), bad: true }
  ];
  const result = buildBehavioralArchaeology(revisions);
  assert.equal(result.firstKnownBadRevision, 'c3');
  assert.deepEqual(result.introductionWindow, { lastKnownGood: 'b2', firstKnownBad: 'c3' });
  assert.match(result.limitation, /not.*causal proof/i);
});


test('builds and verifies a full causal proof only from independently replayed bounded evidence', () => {
  const reachability = findReachableInvalidStates({
    initialState: { order: { status: 'draft', payment: 'unpaid' } },
    transitions: [
      { id: 'e1', afterState: { order: { status: 'draft', payment: 'unpaid' } }, evidenceRefs: ['ev1'] },
      { id: 'e3b', afterState: { order: { status: 'draft', payment: 'authorized' } }, evidenceRefs: ['ev3b'] },
      { id: 'e4b', afterState: { order: { status: 'pending', payment: 'paid' } }, evidenceRefs: ['ev4b'] },
      { id: 'e2b', afterState: { order: { status: 'confirmed', payment: 'paid' } }, evidenceRefs: ['ev2b'] }
    ],
    invariants: [{
      id: 'paid-order-must-not-be-pending',
      type: 'forbidden-state',
      forbiddenState: {
        'order.status': 'pending',
        'order.payment': 'paid'
      }
    }]
  });

  const minimized = minimizePath(counterfactual, (candidate) =>
    candidate.some((event) => event.id === 'e1') &&
    candidate.some((event) => event.id === 'e3b') &&
    candidate.some((event) => event.id === 'e4b')
  );
  const replayEvidence = {
    status: 'reproduced',
    independent: true,
    baselineEvents: baseline,
    counterfactualEvents: counterfactual,
    minimizedEvents: minimized.events,
    minimizedInvalid: true,
    invariantId: 'paid-order-must-not-be-pending',
    evidenceRefs: ['replay:baseline', 'replay:counterfactual', 'replay:minimized']
  };

  const proof = buildDeepBehaviorProof({
    baseline,
    counterfactual,
    intervention: { type: 'reorder', bounded: true, safe: true, safeFixtureOnly: true },
    invariant: {
      id: 'paid-order-must-not-be-pending',
      type: 'forbidden-state',
      forbiddenState: {
        'order.status': 'pending',
        'order.payment': 'paid'
      }
    },
    reachability,
    minimizedPath: minimized,
    replayEvidence
  });

  assert.equal(proof.claim.level, 'full-causal-proof');
  assert.equal(proof.claim.canUseWordCause, true);
  assert.match(proof.proofId, /^proof:[a-f0-9]{24}$/);
  assert.equal(verifyDeepBehaviorProof(proof).valid, true);
  assert.deepEqual(proof.invalidState.path.events.map((event) => event.eventId), ['e1', 'e3b', 'e4b']);
  assert.ok(proof.invalidState.path.startStateDigest);

  const tampered = structuredClone(proof);
  tampered.invalidState.stateDigest = 'tampered';
  assert.equal(verifyDeepBehaviorProof(tampered).valid, false);

  const invalidClaim = structuredClone(proof);
  invalidClaim.claim.canUseWordCause = false;
  delete invalidClaim.proofHash;
  delete invalidClaim.proofId;
  invalidClaim.proofHash = behaviorDigest(invalidClaim);
  invalidClaim.proofId = 'proof:' + invalidClaim.proofHash.slice(0, 24);
  assert.equal(verifyDeepBehaviorProof(invalidClaim).valid, false);
});


test('causal proof builder rejects a reachability path that is not the counterfactual prefix', () => {
  const invariant = {
    id: 'paid-order-must-not-be-pending',
    type: 'forbidden-state',
    forbiddenState: {
      'order.status': 'pending',
      'order.payment': 'paid'
    }
  };

  const unrelatedReachability = findReachableInvalidStates({
    initialState: { order: { status: 'draft', payment: 'unpaid' } },
    transitions: [
      { id: 'foreign-1', afterState: { order: { status: 'pending', payment: 'paid' } }, evidenceRefs: ['foreign:evidence'] }
    ],
    invariants: [invariant]
  });

  const minimized = minimizePath(counterfactual, (candidate) =>
    candidate.some((event) => event.id === 'e1') &&
    candidate.some((event) => event.id === 'e3b') &&
    candidate.some((event) => event.id === 'e4b')
  );

  const proof = buildDeepBehaviorProof({
    baseline,
    counterfactual,
    intervention: { type: 'reorder', bounded: true, safe: true },
    invariant,
    reachability: unrelatedReachability,
    minimizedPath: minimized,
    replayEvidence: {
      status: 'reproduced',
      independent: true,
      baselineEvents: baseline,
      counterfactualEvents: counterfactual,
      minimizedEvents: minimized.events,
      minimizedInvalid: true,
      invariantId: invariant.id,
      evidenceRefs: ['replay:independent']
    }
  });

  assert.equal(proof.claim.level, 'replay-proven');
  assert.equal(proof.claim.canUseWordCause, true);
});

test('causal proof verifier rejects semantically tampered state paths even when the proof hash is recomputed', () => {
  const reachability = findReachableInvalidStates({
    initialState: { order: { status: 'draft', payment: 'unpaid' } },
    transitions: [
      { id: 'e1', afterState: { order: { status: 'draft', payment: 'unpaid' } }, evidenceRefs: ['ev1'] },
      { id: 'e3b', afterState: { order: { status: 'draft', payment: 'authorized' } }, evidenceRefs: ['ev3b'] },
      { id: 'e4b', afterState: { order: { status: 'pending', payment: 'paid' } }, evidenceRefs: ['ev4b'] },
      { id: 'e2b', afterState: { order: { status: 'confirmed', payment: 'paid' } }, evidenceRefs: ['ev2b'] }
    ],
    invariants: [{
      id: 'paid-order-must-not-be-pending',
      type: 'forbidden-state',
      forbiddenState: {
        'order.status': 'pending',
        'order.payment': 'paid'
      }
    }]
  });

  const minimized = minimizePath(counterfactual, (candidate) =>
    candidate.some((event) => event.id === 'e1') &&
    candidate.some((event) => event.id === 'e3b') &&
    candidate.some((event) => event.id === 'e4b')
  );

  const invariant = {
    id: 'paid-order-must-not-be-pending',
    type: 'forbidden-state',
    forbiddenState: {
      'order.status': 'pending',
      'order.payment': 'paid'
    }
  };

  const proof = buildDeepBehaviorProof({
    baseline,
    counterfactual,
    intervention: { type: 'reorder', bounded: true, safe: true },
    invariant,
    reachability,
    minimizedPath: minimized,
    replayEvidence: {
      status: 'reproduced',
      independent: true,
      baselineEvents: baseline,
      counterfactualEvents: counterfactual,
      minimizedEvents: minimized.events,
      minimizedInvalid: true,
      invariantId: invariant.id,
      evidenceRefs: ['replay:independent']
    }
  });

  assert.equal(verifyDeepBehaviorProof(proof).valid, true);

  const tamperedBinding = structuredClone(proof);
  tamperedBinding.counterfactualEventIds = ['foreign-event', ...tamperedBinding.counterfactualEventIds.slice(1)];
  delete tamperedBinding.proofHash;
  delete tamperedBinding.proofId;
  tamperedBinding.proofHash = behaviorDigest(tamperedBinding);
  tamperedBinding.proofId = 'proof:' + tamperedBinding.proofHash.slice(0, 24);
  const bindingVerification = verifyDeepBehaviorProof(tamperedBinding);
  assert.equal(bindingVerification.valid, false);
  assert.equal(bindingVerification.reason, 'causal-path-not-bound-to-counterfactual');

  const tampered = structuredClone(proof);
  const lastEvent = tampered.invalidState.path.events.at(-1);
  lastEvent.state = {
    order: { status: 'confirmed', payment: 'paid' }
  };
  lastEvent.stateDigest = behaviorDigest(lastEvent.state);
  tampered.invalidState.stateDigest = lastEvent.stateDigest;
  delete tampered.proofHash;
  delete tampered.proofId;
  tampered.proofHash = behaviorDigest(tampered);
  tampered.proofId = 'proof:' + tampered.proofHash.slice(0, 24);

  const verification = verifyDeepBehaviorProof(tampered);
  assert.equal(verification.valid, false);
  assert.equal(verification.reason, 'invalid-state-invariant-not-reached');
});

test('causal proof builder refuses full-proof promotion when replay is bound to a different invariant', () => {
  const reachability = findReachableInvalidStates({
    initialState: { order: { status: 'draft', payment: 'unpaid' } },
    transitions: [
      { id: 'e1', afterState: { order: { status: 'draft', payment: 'unpaid' } }, evidenceRefs: ['ev1'] },
      { id: 'e3b', afterState: { order: { status: 'draft', payment: 'authorized' } }, evidenceRefs: ['ev3b'] },
      { id: 'e4b', afterState: { order: { status: 'pending', payment: 'paid' } }, evidenceRefs: ['ev4b'] }
    ],
    invariants: [{
      id: 'paid-order-must-not-be-pending',
      type: 'forbidden-state',
      forbiddenState: {
        'order.status': 'pending',
        'order.payment': 'paid'
      }
    }]
  });

  const minimized = minimizePath(counterfactual, (candidate) =>
    candidate.some((event) => event.id === 'e1') &&
    candidate.some((event) => event.id === 'e3b') &&
    candidate.some((event) => event.id === 'e4b')
  );

  const invariant = {
    id: 'paid-order-must-not-be-pending',
    type: 'forbidden-state',
    forbiddenState: {
      'order.status': 'pending',
      'order.payment': 'paid'
    }
  };

  const proof = buildDeepBehaviorProof({
    baseline,
    counterfactual,
    intervention: { type: 'reorder', bounded: true, safe: true },
    invariant,
    reachability,
    minimizedPath: minimized,
    replayEvidence: {
      status: 'reproduced',
      independent: true,
      baselineEvents: baseline,
      counterfactualEvents: counterfactual,
      minimizedEvents: minimized.events,
      minimizedInvalid: true,
      invariantId: 'different-invariant',
      evidenceRefs: ['replay:independent']
    }
  });

  assert.notEqual(proof.claim.level, 'full-causal-proof');
  assert.equal(proof.claim.canUseWordCause, false);
});

test('causal proof verifier rejects a full proof whose invalid-state evidence is absent', () => {
  const reachability = findReachableInvalidStates({
    initialState: { order: { status: 'draft', payment: 'unpaid' } },
    transitions: [
      { id: 'e1', afterState: { order: { status: 'draft', payment: 'unpaid' } }, evidenceRefs: ['ev1'] },
      { id: 'e3b', afterState: { order: { status: 'draft', payment: 'authorized' } }, evidenceRefs: ['ev3b'] },
      { id: 'e4b', afterState: { order: { status: 'pending', payment: 'paid' } }, evidenceRefs: ['ev4b'] }
    ],
    invariants: [{
      id: 'paid-order-must-not-be-pending',
      type: 'forbidden-state',
      forbiddenState: {
        'order.status': 'pending',
        'order.payment': 'paid'
      }
    }]
  });

  const minimized = minimizePath(counterfactual, (candidate) =>
    candidate.some((event) => event.id === 'e1') &&
    candidate.some((event) => event.id === 'e3b') &&
    candidate.some((event) => event.id === 'e4b')
  );

  const proof = buildDeepBehaviorProof({
    baseline,
    counterfactual,
    intervention: { type: 'reorder', bounded: true, safe: true },
    invariant: {
      id: 'paid-order-must-not-be-pending',
      type: 'forbidden-state',
      forbiddenState: {
        'order.status': 'pending',
        'order.payment': 'paid'
      }
    },
    reachability,
    minimizedPath: minimized,
    replayEvidence: {
      status: 'reproduced',
      independent: true,
      baselineEvents: baseline,
      counterfactualEvents: counterfactual,
      minimizedEvents: minimized.events,
      minimizedInvalid: true,
      invariantId: 'paid-order-must-not-be-pending',
      evidenceRefs: ['replay:independent']
    }
  });

  proof.invalidState.evidenceRefs = [];
  delete proof.proofHash;
  delete proof.proofId;
  proof.proofHash = behaviorDigest(proof);
  proof.proofId = 'proof:' + proof.proofHash.slice(0, 24);

  const verification = verifyDeepBehaviorProof(proof);
  assert.equal(verification.valid, false);
  assert.equal(verification.reason, 'invalid-state-evidence-missing');
});

test('causal proof refuses to upgrade when replay is not independently reproduced', () => {
  const reachability = findReachableInvalidStates({
    initialState: { order: { status: 'draft', payment: 'unpaid' } },
    transitions: [
      { id: 'e1', afterState: { order: { status: 'draft', payment: 'unpaid' } }, evidenceRefs: ['ev1'] },
      { id: 'e3b', afterState: { order: { status: 'draft', payment: 'authorized' } }, evidenceRefs: ['ev3b'] },
      { id: 'e4b', afterState: { order: { status: 'pending', payment: 'paid' } }, evidenceRefs: ['ev4b'] }
    ],
    invariants: [{
      id: 'paid-order-must-not-be-pending',
      type: 'forbidden-state',
      forbiddenState: {
        'order.status': 'pending',
        'order.payment': 'paid'
      }
    }]
  });

  const minimized = minimizePath(counterfactual, (candidate) =>
    candidate.some((event) => event.id === 'e1') &&
    candidate.some((event) => event.id === 'e3b') &&
    candidate.some((event) => event.id === 'e4b')
  );

  const proof = buildDeepBehaviorProof({
    baseline,
    counterfactual,
    intervention: { type: 'reorder', bounded: true, safe: true, safeFixtureOnly: true },
    invariant: { id: 'paid-order-must-not-be-pending', type: 'forbidden-state', forbiddenState: {
      'order.status': 'pending',
      'order.payment': 'paid'
    } },
    reachability,
    minimizedPath: minimized,
    replayEvidence: {
      status: 'reproduced',
      independent: false,
      baselineEvents: baseline,
      counterfactualEvents: counterfactual,
      minimizedEvents: minimized.events,
      minimizedInvalid: true,
      invariantId: 'paid-order-must-not-be-pending',
      evidenceRefs: ['replay:non-independent']
    }
  });

  assert.notEqual(proof.claim.level, 'full-causal-proof');
  assert.equal(proof.claim.canUseWordCause, false);
  assert.equal(verifyDeepBehaviorProof(proof).valid, true);
});

test('causal proof pipeline blocks E5 when the initial state already violates the target invariant', () => {
  const execution = {
    schema: 'witness-counterfactual-execution.v1',
    execution: 'completed',
    valid: true,
    baselineEvents: baseline,
    counterfactualEvents: counterfactual,
    intervention: { type: 'reorder', bounded: true, safe: true },
    stateSnapshots: [
      { eventId: 'e1', state: { order: { status: 'pending', payment: 'paid' } }, evidenceRefs: ['snap:e1'] },
      { eventId: 'e3b', state: { order: { status: 'pending', payment: 'paid' } }, evidenceRefs: ['snap:e3b'] },
      { eventId: 'e4b', state: { order: { status: 'pending', payment: 'paid' } }, evidenceRefs: ['snap:e4b'] },
      { eventId: 'e2b', state: { order: { status: 'confirmed', payment: 'paid' } }, evidenceRefs: ['snap:e2b'] }
    ]
  };

  const result = buildDeepBehaviorProofFromExecution({
    execution,
    invariant: {
      id: 'paid-order-must-not-be-pending',
      type: 'forbidden-state',
      forbiddenState: {
        'order.status': 'pending',
        'order.payment': 'paid'
      }
    },
    initialState: {
      order: { status: 'pending', payment: 'paid' }
    },
    replayEvidence: {
      status: 'reproduced',
      independent: true,
      baselineEvents: baseline,
      counterfactualEvents: counterfactual,
      minimizedEvents: counterfactual,
      minimizedInvalid: true,
      invariantId: 'paid-order-must-not-be-pending',
      evidenceRefs: ['replay:e5']
    }
  });

  assert.equal(result.status, 'blocked');
  assert.equal(result.reason, 'INITIAL_STATE_ALREADY_INVALID');
});
test('counterfactual planner rejects unsafe or production interventions fail-closed', () => {
  const events = [{
    id: 'safe-read',
    kind: 'read',
    semantics: { safeForReplay: true, sideEffect: 'read-only' }
  }];

  assert.equal(validateIntervention({
    type: 'delay-event',
    eventId: 'safe-read',
    delayMs: 250,
    bounded: false,
    safe: true
  }, { events, environment: 'fixture' }).valid, false);

  assert.equal(validateIntervention({
    type: 'delay-event',
    eventId: 'safe-read',
    delayMs: 250,
    bounded: true,
    safe: true,
    production: true
  }, { events, environment: 'fixture' }).valid, false);
});

test('commutativity is blocked by explicit dependencies and allowed for independent read-only events', () => {
  const a = { id: 'a', semantics: { sideEffect: 'read-only' } };
  const b = { id: 'b', semantics: { sideEffect: 'read-only' } };
  assert.equal(areEventsCommutable(a, b), true);
  assert.equal(areEventsCommutable(a, { ...b, semantics: { sideEffect: 'read-only', dependsOn: ['a'] } }), false);
});

test('counterfactual planner reports branch-budget exhaustion instead of claiming exhaustive search', () => {
  const events = [{
    id: 'a',
    sequence: 1,
    kind: 'read',
    semantics: { safeForReplay: true, sideEffect: 'read-only' }
  }];

  const plan = planCounterfactualExploration({
    events,
    environment: 'unknown',
    maxBranches: 1,
    maxDepth: 2,
    maxInterventionsPerBranch: 1,
    delayBuckets: [100, 200]
  });

  assert.equal(plan.summary.planned, 1);
  assert.equal(plan.summary.budgetExhausted, true);
  assert.equal(plan.exhaustiveWithinBounds, false);
});

test('counterfactual planner is deterministic, bounded, and fixture-only for duplicate replay', () => {
  const events = [
    { id: 'a', sequence: 1, kind: 'read', semantics: { safeForReplay: true, sideEffect: 'read-only', resourceKey: 'catalog' } },
    { id: 'b', sequence: 2, kind: 'read', semantics: { safeForReplay: true, sideEffect: 'read-only', resourceKey: 'profile' } }
  ];

  const first = planCounterfactualExploration({
    events,
    environment: 'fixture',
    maxBranches: 8,
    maxDepth: 4,
    maxInterventionsPerBranch: 1,
    delayBuckets: [100, 200]
  });
  const second = planCounterfactualExploration({
    events,
    environment: 'fixture',
    maxBranches: 8,
    maxDepth: 4,
    maxInterventionsPerBranch: 1,
    delayBuckets: [100, 200]
  });

  assert.equal(first.execution, 'not-run');
  assert.equal(first.summary.failClosed, true);
  assert.equal(first.candidates.length <= 8, true);
  assert.equal(first.candidates.some(c => c.intervention.type === 'duplicate-event-replay'), true);
  assert.deepEqual(first, second);
  assert.match(first.candidates[0].branchId, /^cf:[a-f0-9]{20}$/);
});

test('proof pipeline blocks execution evidence when a counterfactual state has no evidence reference', async () => {
  const execution = {
    schema: 'witness-counterfactual-execution.v1',
    execution: 'completed',
    valid: true,
    intervention: { type: 'delay-event', bounded: true, safe: true },
    baselineEvents: [
      { id: 'e1', sequence: 1, kind: 'a', evidenceRefs: ['ev:a'] }
    ],
    counterfactualEvents: [
      { id: 'e1', sequence: 1, kind: 'a', evidenceRefs: [] }
    ],
    stateSnapshots: [
      { eventId: 'e1', state: { status: 'invalid' }, evidenceRefs: [] }
    ]
  };

  const result = buildDeepBehaviorProofFromExecution({
    execution,
    invariant: {
      id: 'status-must-not-be-invalid',
      type: 'forbidden-state',
      forbiddenState: { status: 'invalid' }
    },
    initialState: { status: 'queued' }
  });

  assert.equal(result.status, 'blocked');
  assert.equal(result.reason, 'STATE_EVIDENCE_MISSING');
  assert.deepEqual(result.missingEventIds, ['e1']);
});

test('executed counterfactual flows through reachability, minimization, and proof verification as one pipeline', async () => {
  const events = [
    {
      id: 'pipeline-1',
      sequence: 1,
      kind: 'job-start',
      actor: 'system',
      source: 'fixture',
      name: 'start-job',
      beforeState: 'P0',
      afterState: 'P1',
      semantics: { safeForReplay: true, sideEffect: 'read-only' },
      evidenceRefs: ['pipeline:e1']
    },
    {
      id: 'pipeline-2',
      sequence: 2,
      kind: 'job-complete',
      actor: 'system',
      source: 'fixture',
      name: 'complete-job',
      beforeState: 'P1',
      afterState: 'P2',
      semantics: { safeForReplay: true, sideEffect: 'read-only' },
      evidenceRefs: ['pipeline:e2']
    }
  ];

  const plan = planCounterfactualExploration({
    events,
    environment: 'fixture',
    maxBranches: 4,
    maxDepth: 2,
    maxInterventionsPerBranch: 1,
    delayBuckets: [100]
  });
  const candidate = plan.candidates.find(item => item.intervention.type === 'delay-event');
  assert.ok(candidate);

  const execution = await executeCounterfactualPlan({
    plan,
    branchId: candidate.branchId,
    events,
    environment: 'fixture',
    execute: async () => ({
      counterfactualEvents: events.map(event =>
        event.id === 'pipeline-2'
          ? { ...event, afterState: 'Pbad', semantics: { ...event.semantics, delayedOutcome: 'invalid' } }
          : event
      ),
      stateSnapshots: [
        { eventId: 'pipeline-1', state: { job: { status: 'running' } }, evidenceRefs: ['pipeline:state-1'] },
        { eventId: 'pipeline-2', state: { job: { status: 'invalid' } }, evidenceRefs: ['pipeline:state-2'] }
      ],
      evidenceRefs: ['pipeline:execution']
    })
  });

  const analysis = buildDeepBehaviorProofFromExecution({
    execution,
    invariant: {
      id: 'job-must-not-be-invalid',
      type: 'forbidden-state',
      forbiddenState: { 'job.status': 'invalid' }
    },
    initialState: { job: { status: 'queued' } },
    minimizeReplay: candidateEvents => candidateEvents.some(event => event.id === 'pipeline-2'),
    replayEvidence: {
      status: 'reproduced',
      independent: true,
      minimizedInvalid: true,
      invariantId: 'job-must-not-be-invalid',
      evidenceRefs: ['pipeline:replay']
    }
  });

  assert.equal(analysis.status, 'verified');
  assert.equal(analysis.reachability.summary.reachableInvalidStates, 1);
  assert.deepEqual(analysis.minimizedPath.events.map(event => event.id), ['pipeline-2']);
  assert.equal(analysis.proof.claim.level, 'full-causal-proof');
  assert.equal(analysis.proof.claim.canUseWordCause, true);
  assert.equal(analysis.verification.valid, true);
});

test('counterfactual execution is explicit, fixture-only, digest-bound, and fail-closed', async () => {
  const events = [{
    id: 'safe-read',
    sequence: 1,
    kind: 'read',
    semantics: { safeForReplay: true, sideEffect: 'read-only' }
  }];
  const plan = planCounterfactualExploration({
    events,
    environment: 'fixture',
    maxBranches: 4,
    maxDepth: 2,
    maxInterventionsPerBranch: 1,
    delayBuckets: [100]
  });
  const candidate = plan.candidates[0];

  const result = await executeCounterfactualPlan({
    plan,
    branchId: candidate.branchId,
    events,
    environment: 'fixture',
    execute: async ({ intervention, baselineEvents }) => ({
      counterfactualEvents: baselineEvents.map(event =>
        event.id === intervention.eventId
          ? { ...event, semantics: { ...event.semantics, delayed: intervention.delayMs } }
          : event
      ),
      evidenceRefs: ['fixture:execution']
    })
  });

  assert.equal(result.execution, 'completed');
  assert.equal(result.valid, true);
  assert.equal(result.baselineDigest, plan.baselineDigest);
  assert.equal(result.executorEvidenceRefs[0], 'fixture:execution');

  const blocked = await executeCounterfactualPlan({
    plan,
    branchId: candidate.branchId,
    events,
    environment: 'production',
    execute: async () => ({ counterfactualEvents: events })
  });
  assert.equal(blocked.execution, 'blocked');
  assert.equal(blocked.reason, 'FIXTURE_EXECUTION_ONLY');

  const tamperedBaseline = await executeCounterfactualPlan({
    plan,
    branchId: candidate.branchId,
    events: [{ ...events[0], semantics: { safeForReplay: true, sideEffect: 'read-only', changed: true } }],
    environment: 'fixture',
    execute: async () => ({ counterfactualEvents: events })
  });
  assert.equal(tamperedBaseline.execution, 'blocked');
  assert.equal(tamperedBaseline.reason, 'BASELINE_DIGEST_MISMATCH');
});

test('counterfactual planner refuses to generate a fixture duplicate from an unknown runtime', () => {
  const events = [{
    id: 'safe-read',
    sequence: 1,
    kind: 'read',
    semantics: { safeForReplay: true, sideEffect: 'read-only' }
  }];
  const plan = planCounterfactualExploration({
    events,
    environment: 'unknown',
    maxBranches: 8
  });
  assert.equal(plan.candidates.some(c => c.intervention.type === 'duplicate-event-replay'), false);
});


test('historical replay planner selects known-good, known-bad, and bounded neighboring revisions without executing', () => {
  const archaeology = {
    schema: 'witness-behavior-archaeology.v1',
    firstKnownBadRevision: 'badsha',
    introductionWindow: { lastKnownGood: 'goodsha', firstKnownBad: 'badsha' },
    history: [
      { sha: 'newer1', message: 'newer', behaviorObserved: false, behaviorDigests: [], observedRuns: [], badObserved: false },
      { sha: 'badsha', message: 'bad', behaviorObserved: true, behaviorDigests: ['behavior-bad'], observedRuns: ['run-bad'], badObserved: true },
      { sha: 'midsha', message: 'between', behaviorObserved: false, behaviorDigests: [], observedRuns: [], badObserved: false },
      { sha: 'goodsha', message: 'good', behaviorObserved: true, behaviorDigests: ['behavior-good'], observedRuns: ['run-good'], badObserved: false },
      { sha: 'oldsha', message: 'old', behaviorObserved: false, behaviorDigests: [], observedRuns: [], badObserved: false }
    ]
  };

  const plan = planHistoricalReplay({
    archaeology,
    maxReplays: 6,
    maxHistoryDistance: 1
  });

  assert.equal(plan.schema, HISTORICAL_REPLAY_PLAN_SCHEMA);
  assert.equal(plan.status, 'planned');
  assert.equal(plan.execution, 'not-run');
  assert.equal(plan.safety, 'fail-closed');
  assert.equal(plan.causal, false);
  assert.deepEqual(plan.anchors.resolvedHistoryIndexes, {
    lastKnownGood: 3,
    firstKnownBad: 1
  });
  assert.equal(plan.candidates.length, 5);
  assert.deepEqual(
    plan.candidates.map(candidate => candidate.revision),
    ['badsha', 'goodsha', 'newer1', 'midsha', 'oldsha']
  );
  assert.deepEqual(
    plan.candidates.slice(0, 2).map(candidate => candidate.role),
    ['first-known-bad', 'last-known-good']
  );
  assert.ok(plan.candidates.every(candidate => candidate.execution === 'not-run'));
  assert.ok(plan.candidates.every(candidate => candidate.causalClaim === 'historical-correlation-only'));
  assert.match(plan.limitation, /does not establish commit causality/i);
});

test('historical replay planning is bounded, deterministic, and reports exhaustion explicitly', () => {
  const archaeology = {
    schema: 'witness-behavior-archaeology.v1',
    firstKnownBadRevision: 'r4',
    introductionWindow: { lastKnownGood: 'r6', firstKnownBad: 'r4' },
    history: [
      { sha: 'r1', message: 'r1', behaviorObserved: false },
      { sha: 'r2', message: 'r2', behaviorObserved: false },
      { sha: 'r3', message: 'r3', behaviorObserved: false },
      { sha: 'r4', message: 'r4', behaviorObserved: true, badObserved: true, behaviorDigests: ['bad'], observedRuns: ['bad-run'] },
      { sha: 'r5', message: 'r5', behaviorObserved: false },
      { sha: 'r6', message: 'r6', behaviorObserved: true, badObserved: false, behaviorDigests: ['good'], observedRuns: ['good-run'] },
      { sha: 'r7', message: 'r7', behaviorObserved: false },
      { sha: 'r8', message: 'r8', behaviorObserved: false }
    ]
  };

  const args = { archaeology, maxReplays: 3, maxHistoryDistance: 3 };
  const first = planHistoricalReplay(args);
  const second = planHistoricalReplay(args);

  assert.deepEqual(first, second);
  assert.equal(first.candidates.length, 3);
  assert.equal(first.summary.eligible > first.summary.planned, true);
  assert.equal(first.summary.budgetExhausted, true);
  assert.equal(first.summary.exhaustiveWithinBounds, false);
  assert.match(first.planId, /^hist-plan:[a-f0-9]{24}$/);
});

test('historical replay planning fails closed when there is no behavioral observation', () => {
  const result = planHistoricalReplay({
    archaeology: {
      schema: 'witness-behavior-archaeology.v1',
      history: [
        { sha: 'goodsha', behaviorObserved: false },
        { sha: 'badsha', behaviorObserved: false }
      ],
      introductionWindow: { lastKnownGood: 'goodsha', firstKnownBad: 'badsha' }
    }
  });

  assert.equal(result.status, 'blocked');
  assert.equal(result.reason, 'NO_BEHAVIORAL_OBSERVATION');
  assert.equal(result.candidates.length, 0);
  assert.equal(result.execution, 'not-run');
  assert.equal(result.causal, false);
});

const execFileAsync = promisify(execFile);

test('historical replay executor replays a real local revision in an isolated worktree without mutating the source', async () => {
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-historical-replay-fixture-'));
  try {
    const git = async (...args) => execFileAsync('git', args, { cwd: repoDir, maxBuffer: 1024 * 1024 });
    await git('init', '-b', 'main');
    await git('config', 'user.email', 'witness-test@example.invalid');
    await git('config', 'user.name', 'WITNESS Test');

    await fs.writeFile(path.join(repoDir, 'behavior.txt'), 'good\n', 'utf8');
    await git('add', 'behavior.txt');
    await git('commit', '-m', 'known good behavior');
    const { stdout: goodShaRaw } = await git('rev-parse', 'HEAD');
    const goodSha = goodShaRaw.trim();

    await fs.writeFile(path.join(repoDir, 'behavior.txt'), 'bad\n', 'utf8');
    await git('add', 'behavior.txt');
    await git('commit', '-m', 'known bad behavior');
    const { stdout: badShaRaw } = await git('rev-parse', 'HEAD');
    const badSha = badShaRaw.trim();

    const archaeology = {
      schema: 'witness-behavior-archaeology.v1',
      firstKnownBadRevision: badSha,
      introductionWindow: { lastKnownGood: goodSha, firstKnownBad: badSha },
      history: [
        { sha: badSha, behaviorObserved: true, badObserved: true, behaviorDigests: ['bad'], observedRuns: ['run-bad'] },
        { sha: goodSha, behaviorObserved: true, badObserved: false, behaviorDigests: ['good'], observedRuns: ['run-good'] }
      ]
    };
    const plan = planHistoricalReplay({
      archaeology,
      maxReplays: 2,
      maxHistoryDistance: 1
    });
    const badCandidate = plan.candidates.find(candidate => candidate.revision === badSha);
    assert.ok(badCandidate);

    const result = await executeHistoricalReplayPlan({
      plan,
      replayId: badCandidate.replayId,
      repo: repoDir,
      execute: async ({ worktreePath, revision, candidate }) => {
        const content = await fs.readFile(path.join(worktreePath, 'behavior.txt'), 'utf8');
        return {
          revision,
          candidateRevision: candidate.revision,
          observedBehavior: content.trim(),
          evidenceRefs: ['fixture:' + candidate.revision]
        };
      }
    });

    assert.equal(result.schema, HISTORICAL_REPLAY_EXECUTION_SCHEMA);
    assert.equal(result.execution, 'completed');
    assert.equal(result.valid, true);
    assert.equal(result.safety, 'fail-closed');
    assert.equal(result.causal, false);
    assert.equal(result.requestedRevision, badSha);
    assert.equal(result.resolvedRevision, badSha);
    assert.equal(result.observation.observedBehavior, 'bad');
    assert.deepEqual(result.evidenceRefs, ['fixture:' + badSha]);

    const sourceContent = await fs.readFile(path.join(repoDir, 'behavior.txt'), 'utf8');
    assert.equal(sourceContent.trim(), 'bad');
    const { stdout: sourceStatus } = await git('status', '--porcelain');
    assert.equal(sourceStatus.trim(), '');
    const { stdout: worktrees } = await git('worktree', 'list', '--porcelain');
    assert.equal((worktrees.match(/worktree /g) || []).length, 1);
  } finally {
    await fs.rm(repoDir, { recursive: true, force: true });
  }
});

test('historical replay executor fails closed without an explicit executor or for a non-commit revision', async () => {
  const blocked = await executeHistoricalReplayPlan({
    plan: {
      schema: HISTORICAL_REPLAY_PLAN_SCHEMA,
      execution: 'not-run',
      safety: 'fail-closed',
      candidates: [{ replayId: 'hist:test', revision: 'HEAD', sha: 'HEAD', execution: 'not-run' }]
    },
    replayId: 'hist:test',
    repo: process.cwd()
  });
  assert.equal(blocked.execution, 'blocked');
  assert.equal(blocked.reason, 'EXECUTOR_REQUIRED');

  const nonCommitPlan = {
    schema: HISTORICAL_REPLAY_PLAN_SCHEMA,
    execution: 'not-run',
    safety: 'fail-closed',
    candidates: [{ replayId: 'hist:test-tree', revision: 'refs/heads', sha: 'refs/heads', execution: 'not-run' }]
  };
  const nonCommit = await executeHistoricalReplayPlan({
    plan: nonCommitPlan,
    replayId: 'hist:test-tree',
    repo: process.cwd(),
    execute: async () => ({})
  });
  assert.equal(nonCommit.execution, 'blocked');
  assert.equal(nonCommit.reason === 'REVISION_NOT_A_COMMIT' || nonCommit.reason === 'LOCAL_GIT_REPOSITORY_REQUIRED', true);
});

test('historical replay comparison classifies an evidence-backed known-bad behavior without claiming causality', () => {
  const badDigest = behaviorDigest(normalizeBehaviorTimeline([
    { id: 'e1', sequence: 1, kind: 'order-created', name: 'create-order', afterState: 'S1' },
    { id: 'e2', sequence: 2, kind: 'payment-paid', name: 'payment-webhook', afterState: 'Sbad' }
  ]));
  const result = compareHistoricalReplay({
    archaeology: {
      schema: 'witness-behavior-archaeology.v1',
      history: [{
        revision: 'badsha',
        sha: 'badsha',
        behaviorObserved: true,
        badObserved: true,
        behaviorDigests: [badDigest],
        observedRuns: ['run-bad']
      }]
    },
    execution: {
      schema: 'witness-historical-replay-execution.v1',
      execution: 'completed',
      valid: true,
      replayId: 'hist:bad',
      requestedRevision: 'badsha',
      resolvedRevision: 'badsha',
      observation: {
        behaviorEvents: [
          { id: 'e1', sequence: 1, kind: 'order-created', name: 'create-order', afterState: 'S1' },
          { id: 'e2', sequence: 2, kind: 'payment-paid', name: 'payment-webhook', afterState: 'Sbad' }
        ]
      },
      evidenceRefs: ['replay:historical:bad']
    },
    replayId: 'hist:bad'
  });
  assert.equal(result.schema, HISTORICAL_REPLAY_COMPARISON_SCHEMA);
  assert.equal(result.status, 'reproduced-known-bad-behavior');
  assert.equal(result.digestMatchedKnownBehavior, true);
  assert.equal(result.causal, false);
  assert.equal(result.causalClaim, 'historical-correlation-only');
});

test('historical replay comparison distinguishes non-reproduction and missing evidence', () => {
  const expectedDigest = behaviorDigest(normalizeBehaviorTimeline([
    { id: 'e1', sequence: 1, kind: 'good', name: 'known', afterState: 'good' }
  ]));
  const mismatch = compareHistoricalReplay({
    archaeology: {
      schema: 'witness-behavior-archaeology.v1',
      history: [{ revision: 'sha1', behaviorDigests: [expectedDigest], behaviorObserved: true, badObserved: false }]
    },
    execution: {
      schema: 'witness-historical-replay-execution.v1',
      execution: 'completed',
      valid: true,
      requestedRevision: 'sha1',
      resolvedRevision: 'sha1',
      observation: { behaviorEvents: [{ id: 'e1', sequence: 1, kind: 'different', name: 'different', afterState: 'bad' }] },
      evidenceRefs: ['replay:mismatch']
    }
  });
  assert.equal(mismatch.status, 'not-reproduced');

  const missingEvidence = compareHistoricalReplay({
    archaeology: {
      schema: 'witness-behavior-archaeology.v1',
      history: [{ revision: 'sha1', behaviorDigests: [expectedDigest], behaviorObserved: true, badObserved: false }]
    },
    execution: {
      schema: 'witness-historical-replay-execution.v1',
      execution: 'completed',
      valid: true,
      requestedRevision: 'sha1',
      resolvedRevision: 'sha1',
      observation: { behaviorEvents: [{ id: 'e1', sequence: 1, kind: 'good', name: 'known', afterState: 'good' }] },
      evidenceRefs: []
    }
  });
  assert.equal(missingEvidence.status, 'insufficient-evidence');
});

test('historical replay pipeline closes plan -> isolated execution -> behavior comparison without causal overclaim', async () => {
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-historical-pipeline-'));
  try {
    const git = async (...args) => execFileAsync('git', args, { cwd: repoDir, maxBuffer: 1024 * 1024 });
    await git('init', '-b', 'main');
    await git('config', 'user.email', 'witness-test@example.invalid');
    await git('config', 'user.name', 'WITNESS Test');

    await fs.writeFile(path.join(repoDir, 'behavior.txt'), 'good\n', 'utf8');
    await git('add', 'behavior.txt');
    await git('commit', '-m', 'known good');
    const { stdout: goodRaw } = await git('rev-parse', 'HEAD');
    const goodSha = goodRaw.trim();

    await fs.writeFile(path.join(repoDir, 'behavior.txt'), 'bad\n', 'utf8');
    await git('add', 'behavior.txt');
    await git('commit', '-m', 'known bad');
    const { stdout: badRaw } = await git('rev-parse', 'HEAD');
    const badSha = badRaw.trim();

    const badEvents = normalizeBehaviorTimeline([
      { id: 'e1', sequence: 1, kind: 'order-created', name: 'create-order', afterState: 'S1' },
      { id: 'e2', sequence: 2, kind: 'payment-paid', name: 'payment-webhook', afterState: 'Sbad' }
    ]);
    const badDigest = behaviorDigest(badEvents);

    const archaeology = {
      schema: 'witness-behavior-archaeology.v1',
      firstKnownBadRevision: badSha,
      introductionWindow: { lastKnownGood: goodSha, firstKnownBad: badSha },
      history: [
        { sha: badSha, revision: badSha, behaviorObserved: true, badObserved: true, behaviorDigests: [badDigest], observedRuns: ['run-bad'] },
        { sha: goodSha, revision: goodSha, behaviorObserved: true, badObserved: false, behaviorDigests: ['good-digest'], observedRuns: ['run-good'] }
      ]
    };
    const plan = planHistoricalReplay({
      archaeology,
      maxReplays: 2,
      maxHistoryDistance: 1
    });
    const candidate = plan.candidates.find(item => item.revision === badSha);
    assert.ok(candidate);

    const pipeline = await runHistoricalReplayPipeline({
      archaeology,
      plan,
      replayId: candidate.replayId,
      repo: repoDir,
      execute: async ({ worktreePath, revision }) => ({
        behaviorEvents: badEvents,
        revision,
        sourceValue: (await fs.readFile(path.join(worktreePath, 'behavior.txt'), 'utf8')).trim(),
        evidenceRefs: ['pipeline:historical-bad']
      })
    });

    assert.equal(pipeline.schema, HISTORICAL_REPLAY_PIPELINE_SCHEMA);
    assert.equal(pipeline.status, 'reproduced');
    assert.equal(pipeline.execution, 'completed');
    assert.equal(pipeline.causal, false);
    assert.equal(pipeline.causalClaim, 'historical-correlation-only');
    assert.equal(pipeline.comparison.status, 'reproduced-known-bad-behavior');
    assert.equal(pipeline.comparison.observedBehaviorDigest, badDigest);
    assert.equal(pipeline.executionResult.observation.sourceValue, 'bad');
    assert.deepEqual(pipeline.evidenceRefs, ['pipeline:historical-bad']);
  } finally {
    await fs.rm(repoDir, { recursive: true, force: true });
  }
});

test('executeCounterfactualLab validates inputs and blocks invalid interventions', async () => {
  const baselineEvents = [
    { id: 'e1', sequence: 1, kind: 'order-created', name: 'create-order', beforeState: 'S0', afterState: 'S1', semantics: { orderStatus: 'draft' }, evidenceRefs: ['ev1'] }
  ];

  // Test null intervention
  assert.throws(() => {
    executeCounterfactualLab({
      baselineEvents,
      intervention: null,
      executor: async () => ({ counterfactualEvents: [] })
    });
  }, /intervention must be a non-null object/);

  // Test non-object intervention
  assert.throws(() => {
    executeCounterfactualLab({
      baselineEvents,
      intervention: 'invalid',
      executor: async () => ({ counterfactualEvents: [] })
    });
  }, /intervention must be a non-null object/);

  // Test missing executor
  assert.throws(() => {
    executeCounterfactualLab({
      baselineEvents,
      intervention: { type: 'delay-event', eventId: 'e1', delayMs: 250, bounded: true, safe: true }
    });
  }, /executor must be a function/);

  // Test non-function executor
  assert.throws(() => {
    executeCounterfactualLab({
      baselineEvents,
      intervention: { type: 'delay-event', eventId: 'e1', delayMs: 250, bounded: true, safe: true },
      executor: 'not-a-function'
    });
  }, /executor must be a function/);

  // Test non-array baselineEvents
  assert.throws(() => {
    executeCounterfactualLab({
      baselineEvents: 'not-an-array',
      intervention: { type: 'delay-event', eventId: 'e1', delayMs: 250, bounded: true, safe: true },
      executor: async () => ({ counterfactualEvents: [] })
    });
  }, /baselineEvents must be an array/);
});

test('executeCounterfactualLab blocks unsafe interventions', async () => {
  const baselineEvents = [
    { id: 'e1', sequence: 1, kind: 'order-created', name: 'create-order', beforeState: 'S0', afterState: 'S1', semantics: { orderStatus: 'draft', safeForReplay: true }, evidenceRefs: ['ev1'] }
  ];

  const result = await executeCounterfactualLab({
    baselineEvents,
    intervention: { type: 'delay-event', eventId: 'e1', delayMs: 250, bounded: false, safe: true }, // not bounded
    executor: async () => ({ counterfactualEvents: baselineEvents })
  });

  assert.equal(result.status, 'blocked');
  assert.equal(result.reason, 'INTERVENTION_NOT_BOUNDED');
  assert.equal(result.baseline.events, baselineEvents);
  assert.equal(typeof result.baseline.digest, 'string');
  // When blocked, baseline may not have timeline property
  assert.equal(result.counterfactual, null);
  assert.equal(result.analysis, null);
});

test('executeCounterfactualLab blocks production interventions', async () => {
  const baselineEvents = [
    { id: 'e1', sequence: 1, kind: 'order-created', name: 'create-order', beforeState: 'S0', afterState: 'S1', semantics: { orderStatus: 'draft' }, evidenceRefs: ['ev1'] }
  ];

  const result = await executeCounterfactualLab({
    baselineEvents,
    intervention: { type: 'delay-event', eventId: 'e1', delayMs: 250, bounded: true, safe: true, production: true },
    environment: 'production',
    executor: async () => ({ counterfactualEvents: baselineEvents })
  });

  assert.equal(result.status, 'blocked');
  assert.equal(result.reason, 'PRODUCTION_INTERVENTION_FORBIDDEN');
});

test('executeCounterfactualLab executes valid interventions and returns structured result', async () => {
  const baselineEvents = [
    { id: 'e1', sequence: 1, kind: 'order-created', name: 'create-order', beforeState: 'S0', afterState: 'S1', semantics: { orderStatus: 'draft', safeForReplay: true }, evidenceRefs: ['ev1'] },
    { id: 'e2', sequence: 2, kind: 'order-committed', name: 'commit-order', beforeState: 'S1', afterState: 'S2', semantics: { orderStatus: 'confirmed', safeForReplay: true }, evidenceRefs: ['ev2'] }
  ];

  let executionCount = 0;
  const result = await executeCounterfactualLab({
    baselineEvents,
    intervention: { type: 'delay-event', eventId: 'e1', delayMs: 250, bounded: true, safe: true },
    environment: 'fixture',
    executor: async ({ intervention, baselineEvents }) => {
      executionCount++;
      // Simulate delaying the first event
      const delayedEvents = baselineEvents.map(event =>
        event.id === intervention.eventId
          ? { ...event, afterState: `${event.afterState}-delayed` }
          : event
      );
      return {
        counterfactualEvents: delayedEvents,
        evidenceRefs: ['execution-evidence'],
        stateSnapshots: [
          { eventId: 'e1', state: { order: { status: 'draft' } }, evidenceRefs: ['snap1'] }
        ]
      };
    }
  });

  assert.equal(executionCount, 1);
  assert.equal(result.status, 'completed');
  assert.equal(result.intervention.type, 'delay-event');
  assert.equal(result.intervention.eventId, 'e1');
  assert.equal(typeof result.intervention.branchId, 'string');
  assert.equal(result.intervention.branchId.length > 20, true); // cf: + at least 20 chars
  assert.equal(result.baseline.events, baselineEvents);
  assert.equal(typeof result.baseline.digest, 'string');
  assert.equal(Array.isArray(result.baseline.timeline), true);
  assert.notEqual(result.counterfactual, null);
  assert.equal(result.counterfactual.events.length, 2);
  assert.equal(result.counterfactual.events[0].afterState, 'S1-delayed'); // delayed event
  assert.equal(result.counterfactual.events[1].afterState, 'S2'); // unchanged event
  assert.equal(typeof result.counterfactual.digest, 'string');
  assert.notEqual(result.baseline.digest, result.counterfactual.digest);
  assert.equal(result.analysis.changedOutcome, true);
  assert.equal(typeof result.evidenceBridge, 'object');
  assert.deepEqual(result.evidence.assumptions, [
    'Intervention type: delay-event',
    'Environment: fixture',
    'Baseline events accurately represent observed behavior',
    'Counterfactual execution accurately models intervention effects'
  ]);
  assert.deepEqual(result.evidence.uncertainties, [
    'Exact behavioral response to intervention may vary based on hidden state',
    'Environmental factors not captured in baseline may affect outcome',
    'Interaction effects with other concurrent events not modeled'
  ]);
  assert.deepEqual(result.evidence.references, ['execution-evidence', 'snap1']);
  assert.deepEqual(result.metadata, {
    planSummary: result.metadata.planSummary, // This will pass if it exists and is an object
    executionDetails: {
      branchId: result.intervention.branchId,
      candidateIndex: 0
    },
    timestamps: {
      created: result.metadata.timestamps.created // This will pass if it exists and is a string
    }
  });
});

test('executeCounterfactualLab handles execution failures gracefully', async () => {
  const baselineEvents = [
    { id: 'e1', sequence: 1, kind: 'order-created', name: 'create-order', beforeState: 'S0', afterState: 'S1', semantics: { orderStatus: 'draft', safeForReplay: true }, evidenceRefs: ['ev1'] }
  ];

  const result = await executeCounterfactualLab({
    baselineEvents,
    intervention: { type: 'delay-event', eventId: 'e1', delayMs: 250, bounded: true, safe: true },
    environment: 'fixture',
    executor: async () => {
      throw new Error('Executor failed');
    }
  });

  assert.equal(result.status, 'execution-failed');
  assert.equal(result.reason, 'COUNTERFACTUAL_EXECUTION_FAILED');
  assert.equal(result.error, 'Executor failed');
  assert.equal(result.baseline.events, baselineEvents);
  assert.equal(typeof result.baseline.digest, 'string');
  assert.equal(Array.isArray(result.baseline.timeline), true);
  assert.equal(result.counterfactual, null);
  assert.equal(result.analysis, null);
});

test('executeCounterfactualLab finds best matching intervention candidate', async () => {
  const baselineEvents = [
    { id: 'e1', sequence: 1, kind: 'order-created', name: 'create-order', beforeState: 'S0', afterState: 'S1', semantics: { orderStatus: 'draft', safeForReplay: true }, evidenceRefs: ['ev1'] },
    { id: 'e2', sequence: 2, kind: 'order-committed', name: 'commit-order', beforeState: 'S1', afterState: 'S2', semantics: { orderStatus: 'confirmed', safeForReplay: true }, evidenceRefs: ['ev2'] }
  ];

  let executedIntervention = null;
  const result = await executeCounterfactualLab({
    baselineEvents,
    intervention: { type: 'delay-event', eventId: 'e1', delayMs: 500, bounded: true, safe: true }, // 500ms delay
    environment: 'fixture',
    executor: async ({ intervention }) => {
      executedIntervention = intervention;
      return { counterfactualEvents: baselineEvents };
    }
  });

  // Should have executed the intervention we specified (eventId: e1, delayMs: 250 - closest match to 500ms in delay buckets)
  assert.equal(result.status, 'completed');
  assert.equal(executedIntervention.eventId, 'e1');
  assert.equal(executedIntervention.delayMs, 250);
});

test('executeCounterfactualLab handles empty baseline events', async () => {
  const result = await executeCounterfactualLab({
    baselineEvents: [],
    intervention: { type: 'delay-event', eventId: 'nonexistent', delayMs: 250, bounded: true, safe: true },
    environment: 'fixture',
    executor: async () => ({ counterfactualEvents: [] })
  });

  // Should be blocked because the event doesn't exist
  assert.equal(result.status, 'blocked');
  assert.equal(result.reason, 'INTERVENTION_VALIDATION_FAILED');
  assert.match(result.errors[0], /EVENT_NOT_FOUND:/);
});
