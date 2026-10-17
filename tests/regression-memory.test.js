import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRegressionSnapshot,
  compareRegressionRuns,
  evaluateCriticalWorkflowRun,
  buildRegressionTimeline
} from '../src/regression-memory.js';

function result(runId, state, actionState = null) {
  return {
    runId,
    repository: { git: { head: runId } },
    authorization: { origin: 'https://example.test' },
    pages: [{
      persona: 'guest',
      url: 'https://example.test/refund',
      state,
      title: 'Refund',
      text: state === 'forbidden' ? 'Access denied' : 'Refund'
      ,
      transitions: actionState ? [{
        from: 'https://example.test/refund',
        status: 'observed',
        action: { kind: 'button', text: 'Open refund' },
        before: { url: 'https://example.test/refund', state: 'forbidden', text: 'Access denied' },
        after: { url: 'https://example.test/refund', state: actionState, text: 'Refund' }
      }] : []
    }],
    findings: [],
    summary: { confirmedFindings: 0 }
  };
}

test('Regression Memory flags a previously blocked route becoming accessible', () => {
  const previous = buildRegressionSnapshot(result('old', 'forbidden'));
  const current = buildRegressionSnapshot(result('new', 'neutral'));
  const diff = compareRegressionRuns(previous, current);

  assert.equal(diff.status, 'FAIL');
  assert.equal(diff.alert.level, 'red');
  assert.equal(diff.summary.authorizationRegressions, 1);
  assert.equal(diff.authorizationRegressions[0].code, 'REGRESSION-AUTHZ-001');
});

test('Regression Memory flags a previously blocked action becoming accessible', () => {
  const previous = buildRegressionSnapshot(result('old', 'forbidden', 'forbidden'));
  const current = buildRegressionSnapshot(result('new', 'forbidden', 'neutral'));
  const diff = compareRegressionRuns(previous, current);

  assert.equal(diff.status, 'FAIL');
  assert.equal(diff.summary.authorizationRegressions, 1);
  assert.equal(diff.authorizationRegressions[0].code, 'REGRESSION-AUTHZ-002');
});

test('Critical workflow observation is deterministic', () => {
  const current = buildRegressionSnapshot(result('current', 'forbidden'));
  const workflow = {
    schema: 'witness-critical-workflows.v1',
    workflows: [{
      id: 'refund-boundary',
      label: 'Refund boundary',
      steps: [{
        id: 'guest-refund',
        label: 'Guest must be denied at refund',
        persona: 'guest',
        route: '/refund',
        expectedStates: ['forbidden', 'auth-required']
      }]
    }]
  };

  const proof = evaluateCriticalWorkflowRun(current, workflow);
  assert.equal(proof.status, 'PASS');
  assert.equal(proof.steps[0].status, 'EXPECTED');
});

test('Critical workflow boundary regression is release-failing', () => {
  const previous = buildRegressionSnapshot(result('old', 'forbidden'));
  const current = buildRegressionSnapshot(result('new', 'neutral'));
  const workflows = [{
    id: 'refund-boundary',
    label: 'Refund boundary',
    steps: [{
      id: 'guest-refund',
      label: 'Guest must be denied at refund',
      persona: 'guest',
      route: '/refund',
      expectedStates: ['forbidden', 'auth-required']
    }]
  }];

  const diff = compareRegressionRuns(previous, current, { criticalWorkflows: workflows });
  assert.equal(diff.status, 'FAIL');
  assert.equal(diff.summary.criticalWorkflowRegressions, 1);
  assert.equal(diff.criticalWorkflowRegressions[0].code, 'REGRESSION-CRITICAL-001');
});

test('No baseline produces a non-failing first-run state', () => {
  const current = buildRegressionSnapshot(result('first', 'forbidden'));
  const diff = compareRegressionRuns(null, current);
  assert.equal(diff.comparable, false);
  assert.equal(diff.status, 'PASS');
});


test('Regression Timeline preserves the exact losses between persisted runs', () => {
  const previous = buildRegressionSnapshot(result('old', 'forbidden'));
  const current = buildRegressionSnapshot(result('new', 'neutral'));
  const memory = {
    schema: 'witness-memory.v1',
    applicationOrigin: 'https://example.test',
    criticalWorkflows: [],
    regressionRuns: [
      { runId: 'old', repositoryHead: 'old-head', createdAt: '2026-10-01T00:00:00.000Z', snapshot: previous },
      { runId: 'new', repositoryHead: 'new-head', createdAt: '2026-10-02T00:00:00.000Z', snapshot: current }
    ]
  };

  const timeline = buildRegressionTimeline(memory);
  assert.equal(timeline.schema, 'witness-regression-timeline.v1');
  assert.equal(timeline.entries.length, 2);
  assert.equal(timeline.entries[0].status, 'BASELINE');
  assert.equal(timeline.entries[1].status, 'FAIL');
  assert.equal(timeline.entries[1].losses.authorizationRegressions[0].code, 'REGRESSION-AUTHZ-001');
  assert.deepEqual(timeline.entries[1].evidenceAnchors, [
    { runId: 'old', repositoryHead: 'old-head' },
    { runId: 'new', repositoryHead: 'new-head' }
  ]);
});

test('buildRegressionSnapshot captures transition type from observation.transition', () => {
  const observationTypes = ['route-change', 'state-change', 'no-visible-change'];
  for (const expectedType of observationTypes) {
    const result = {
      runId: 'test-run',
      repository: { git: { head: 'test-head' } },
      authorization: { origin: 'https://example.test' },
      pages: [{
        persona: 'guest',
        url: 'https://example.test/page',
        state: 'neutral',
        title: 'Test Page',
        text: 'Test',
        transitions: [{
          from: 'https://example.test/page',
          status: 'observed',
          action: { kind: 'button', text: 'Test Action' },
          before: { url: 'https://example.test/page', state: 'neutral', text: 'Test' },
          after: { url: 'https://example.test/page', state: 'neutral', text: 'Test' },
          observation: {
            transition: expectedType,
            proofLevel: 'observed-no-transition',
            before: { state: 'neutral', fingerprint: 'before' },
            after: { state: 'neutral', fingerprint: 'after' },
            network: { failedCount: 0, successfulCount: 0 },
            action: null
          }
        }]
      }],
      findings: [],
      summary: { confirmedFindings: 0 }
    };

    const snapshot = buildRegressionSnapshot(result);
    const transition = snapshot.transitions[0];
    const outcome = transition.outcomes[0];
    assert.equal(outcome.type, expectedType, `Expected transition type ${expectedType} for observation.transition`);
  }
});

test('buildRegressionSnapshot falls back to interaction when observation.transition missing', () => {
  const result = {
    runId: 'test-run',
    repository: { git: { head: 'test-head' } },
    authorization: { origin: 'https://example.test' },
    pages: [{
      persona: 'guest',
      url: 'https://example.test/page',
      state: 'neutral',
      title: 'Test Page',
      text: 'Test',
      transitions: [{
        from: 'https://example.test/page',
        status: 'observed',
        action: { kind: 'button', text: 'Test Action' },
        before: { url: 'https://example.test/page', state: 'neutral', text: 'Test' },
        after: { url: 'https://example.test/page', state: 'neutral', text: 'Test' },
        // No observation field
      }]
    }],
    findings: [],
    summary: { confirmedFindings: 0 }
  };

  const snapshot = buildRegressionSnapshot(result);
  const transition = snapshot.transitions[0];
  const outcome = transition.outcomes[0];
  assert.equal(outcome.type, 'interaction', 'Expected fallback to interaction when observation missing');
});

test('buildRegressionSnapshot falls back to interaction when observation.transition invalid', () => {
  const result = {
    runId: 'test-run',
    repository: { git: { head: 'test-head' } },
    authorization: { origin: 'https://example.test' },
    pages: [{
      persona: 'guest',
      url: 'https://example.test/page',
      state: 'neutral',
      title: 'Test Page',
      text: 'Test',
      transitions: [{
        from: 'https://example.test/page',
        status: 'observed',
        action: { kind: 'button', text: 'Test Action' },
        before: { url: 'https://example.test/page', state: 'neutral', text: 'Test' },
        after: { url: 'https://example.test/page', state: 'neutral', text: 'Test' },
        observation: {
          // observation.transition is undefined
          proofLevel: 'observed-no-transition',
          before: { state: 'neutral', fingerprint: 'before' },
          after: { state: 'neutral', fingerprint: 'after' },
          network: { failedCount: 0, successfulCount: 0 },
          action: null
        }
      }]
    }],
    findings: [],
    summary: { confirmedFindings: 0 }
  };

  const snapshot = buildRegressionSnapshot(result);
  const transition = snapshot.transitions[0];
  const outcome = transition.outcomes[0];
  assert.equal(outcome.type, 'interaction', 'Expected fallback to interaction when observation.transition undefined');
});
