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
  let state = { order: { exists: false, status: 'new', payment: 'unpaid' } };\n  let invalidSeen = false;
  for (const event of events) {
    if (event.name === 'create-order') {
      state = { order: { exists: true, status: 'draft', payment: 'unpaid' } };
    } else if (event.name === 'commit-order' && state.order.exists) {
      state = { order: { ...state.order, status: 'confirmed' } };
    } else if (event.name === 'authorize-payment' && state.order.exists) {
      state = { order: { ...state.order, payment: 'authorized' } };
    } else if (event.name === 'consume-payment-webhook' && state.order.exists && state.order.payment === 'authorized') {
      state = { order: { ...state.order, status: 'pending', payment: 'paid' } };\n      invalidSeen = true;
    }
  }
  return {
    state,
    invalid: invalidSeen
  };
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
