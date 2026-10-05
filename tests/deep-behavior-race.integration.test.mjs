import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {
  analyzeCounterfactual,
  buildBehaviorTimelineFromScan,
  findReachableInvalidStates,
  minimizePath
} from '../src/deep-behavioral.js';
import { buildDeepBehaviorProof, verifyDeepBehaviorProof } from '../src/deep-behavior-proof.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function replayFixture(events) {
  let state = { order: { exists: false, status: 'new', payment: 'unpaid' } };
  let invalidSeen = false;
  for (const event of events) {
    if (event.name === 'create-order') {
      state = { order: { exists: true, status: 'draft', payment: 'unpaid' } };
    } else if (event.name === 'commit-order' && state.order.exists) {
      state = { order: { ...state.order, status: 'confirmed' } };
    } else if (event.name === 'authorize-payment' && state.order.exists) {
      state = { order: { ...state.order, payment: 'authorized' } };
    } else if (event.name === 'consume-payment-webhook' && state.order.exists && state.order.payment === 'authorized') {
      state = { order: { ...state.order, status: 'pending', payment: 'paid' } };
      invalidSeen = true;
    }
  }
  return {
    state,
    invalid: invalidSeen
  };
}


function replayDuplicateRetry(events) {
  let state = {
    order: { exists: false, status: 'new', payment: 'unpaid', fulfillmentCount: 0 },
    checkA: false,
    checkB: false
  };
  let invalidSeen = false;

  for (const event of events) {
    if (event.name === 'create-order') {
      state.order = { exists: true, status: 'confirmed', payment: 'unpaid', fulfillmentCount: 0 };
    } else if (event.name === 'authorize-payment' && state.order.exists) {
      state.order.payment = 'authorized';
    } else if (event.name === 'check-event-unseen-A' && state.order.payment === 'authorized') {
      state.checkA = true;
    } else if (event.name === 'check-event-unseen-B' && state.order.payment === 'authorized') {
      state.checkB = true;
    } else if (event.name === 'fulfill-order-A' && state.order.payment === 'authorized' && state.checkA) {
      state.order = { ...state.order, payment: 'paid', status: 'fulfilled', fulfillmentCount: state.order.fulfillmentCount + 1 };
      state.checkA = false;
    } else if (event.name === 'fulfill-order-B' && state.order.payment === 'paid' && state.checkB) {
      state.order = { ...state.order, fulfillmentCount: state.order.fulfillmentCount + 1 };
      state.checkB = false;
      if (state.order.fulfillmentCount > 1) invalidSeen = true;
    }
  }

  return { state, invalid: invalidSeen };
}

async function startFixture() {
  const port = 9790 + Math.floor(Math.random() * 200);
  const child = spawn(process.execPath, [path.join(ROOT, 'fixtures/deep-behavior-race/server.mjs')], {
    env: {...process.env, PORT: String(port)},
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('fixture-start-timeout')), 5000);
    const onData = data => {
      if (String(data).includes('Deep behavior race fixture listening')) {
        clearTimeout(timeout);
        resolve();
      }
    };
    child.stdout.on('data', onData);
    child.once('error', reject);
    child.once('exit', code => {
      if (code !== null && code !== 0) reject(new Error('fixture-exited:' + code));
    });
  });

  return {
    url: 'http://127.0.0.1:' + port + '/scenario',
    async close() {
      if (child.exitCode === null) {
        child.kill('SIGTERM');
        await new Promise(resolve => child.once('exit', resolve));
      }
    }
  };
}

test('deep behavioral fixture demonstrates a bounded race causing a reachable invalid state', async () => {
  const fixture = await startFixture();
  try {
    const response = await fetch(fixture.url);
    assert.equal(response.status, 200);
    const payload = await response.json();

    const baseline = payload.scenarios.baseline;
    const counterfactual = payload.scenarios.counterfactual;
    const invariant = payload.invariant;

    const comparison = analyzeCounterfactual({
      baseline,
      variant: counterfactual,
      intervention: payload.intervention
    });

    assert.equal(comparison.changedOutcome, true);
    assert.equal(comparison.causalSupport, true);
    assert.equal(comparison.evidenceLevel, 'intervention-supported');
    assert.equal(comparison.divergence.reason, 'trajectory-diverged');

    const reachability = findReachableInvalidStates({
      initialState: {order: {status: 'draft', payment: 'unpaid'}},
      transitions: counterfactual.map(event => ({
        id: event.id,
        afterState: event.id === 'e4-cf'
          ? {order: {status: 'pending', payment: 'paid'}}
          : event.id === 'e2-cf'
            ? {order: {status: 'confirmed', payment: 'paid'}}
            : {order: {status: 'draft', payment: event.semantics.paymentStatus}},
        evidenceRefs: event.evidenceRefs
      })),
      invariants: [invariant]
    });

    assert.equal(reachability.summary.reachableInvalidStates, 1);
    assert.equal(reachability.reachableInvalidStates[0].classification, 'REACHED');
    assert.deepEqual(reachability.reachableInvalidStates[0].evidenceRefs, ['fixture:e4-cf']);

    const minimized = minimizePath(counterfactual, candidate => replayFixture(candidate).invalid);
    assert.deepEqual(minimized.events.map(event => event.id), ['e1', 'e3-cf', 'e4-cf']);
    assert.equal(replayFixture(minimized.events).invalid, true);

    const proof = buildDeepBehaviorProof({
      baseline,
      counterfactual,
      intervention: payload.intervention,
      invariant,
      reachability,
      minimizedPath: minimized,
      replayEvidence: {
        status: 'reproduced',
        independent: true,
        baselineEvents: baseline,
        counterfactualEvents: counterfactual,
        minimizedEvents: minimized.events,
        minimizedInvalid: replayFixture(minimized.events).invalid,
        invariantId: invariant.id,
        evidenceRefs: ['fixture:replay-baseline', 'fixture:replay-counterfactual', 'fixture:replay-minimized']
      }
    });

    assert.equal(proof.claim.level, 'full-causal-proof');
    assert.equal(proof.claim.canUseWordCause, true);
    assert.equal(verifyDeepBehaviorProof(proof).valid, true);
  } finally {
    await fixture.close();
  }
});


test('duplicate webhook retry race reaches a double-fulfillment state and produces a replay-backed proof', async () => {
  const fixture = await startFixture();
  try {
    const response = await fetch(fixture.url);
    assert.equal(response.status, 200);
    const payload = await response.json();

    const baseline = payload.scenarios.duplicateRetryBaseline;
    const counterfactual = payload.scenarios.duplicateRetryCounterfactual;
    const invariant = payload.duplicateRetryInvariant;

    const comparison = analyzeCounterfactual({
      baseline,
      variant: counterfactual,
      intervention: payload.duplicateRetryIntervention
    });

    assert.equal(comparison.changedOutcome, true);
    assert.equal(comparison.causalSupport, true);
    assert.equal(comparison.evidenceLevel, 'intervention-supported');
    assert.equal(comparison.divergence.reason, 'trajectory-diverged');

    const reachability = findReachableInvalidStates({
      initialState: { order: { exists: false, status: 'new', payment: 'unpaid', fulfillmentCount: 0 } },
      transitions: counterfactual.map(event => ({
        id: event.id,
        afterState: event.semantics.fulfillmentCount === 2
          ? { order: { exists: true, status: 'fulfilled', payment: 'paid', fulfillmentCount: 2 } }
          : event.name === 'fulfill-order-A'
            ? { order: { exists: true, status: 'fulfilled', payment: 'paid', fulfillmentCount: 1 } }
            : { order: { exists: true, status: event.semantics.orderStatus || 'confirmed', payment: event.semantics.paymentStatus || 'authorized', fulfillmentCount: event.semantics.fulfillmentCount ?? 0 } },
        evidenceRefs: event.evidenceRefs
      })),
      invariants: [invariant]
    });

    assert.equal(reachability.summary.reachableInvalidStates, 1);
    assert.equal(reachability.reachableInvalidStates[0].classification, 'REACHED');
    assert.deepEqual(reachability.reachableInvalidStates[0].evidenceRefs, ['fixture:d6-cf']);

    const minimized = minimizePath(counterfactual, candidate => replayDuplicateRetry(candidate).invalid);
    assert.deepEqual(minimized.events.map(event => event.id), ['d1', 'd2', 'd3-cf', 'd4-cf', 'd5-cf', 'd6-cf']);
    assert.equal(replayDuplicateRetry(minimized.events).invalid, true);

    const proof = buildDeepBehaviorProof({
      baseline,
      counterfactual,
      intervention: payload.duplicateRetryIntervention,
      invariant,
      reachability,
      minimizedPath: minimized,
      replayEvidence: {
        status: 'reproduced',
        independent: true,
        baselineEvents: baseline,
        counterfactualEvents: counterfactual,
        minimizedEvents: minimized.events,
        minimizedInvalid: replayDuplicateRetry(minimized.events).invalid,
        invariantId: invariant.id,
        evidenceRefs: ['fixture:retry-baseline', 'fixture:retry-counterfactual', 'fixture:retry-minimized']
      }
    });

    assert.equal(proof.claim.level, 'full-causal-proof');
    assert.equal(proof.claim.canUseWordCause, true);
    assert.equal(verifyDeepBehaviorProof(proof).valid, true);
    assert.deepEqual(proof.invalidState.path.events.map(event => event.eventId), ['d1', 'd2', 'd3-cf', 'd4-cf', 'd5-cf', 'd6-cf']);
  } finally {
    await fixture.close();
  }
});

test('existing WITNESS scan results can be adapted without changing scan behavior', () => {
  const timeline = buildBehaviorTimelineFromScan({
    pages: [{
      persona: 'customer',
      transitions: [{
        action: {kind: 'link-navigation', text: 'Inspect'},
        status: 'observed',
        before: {url: 'http://fixture.local/start', textHash: 'a'},
        after: {url: 'http://fixture.local/next', textHash: 'b'},
        network: [{method: 'GET', url: 'http://fixture.local/api/state', status: 200}]
      }]
    }]
  });

  assert.equal(timeline.length, 3);
  assert.deepEqual(timeline.map(event => event.source), ['browser', 'network', 'state']);
});
