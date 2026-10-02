import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRegressionSnapshot,
  compareRegressionRuns,
  evaluateCriticalWorkflowRun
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
  assert.equal(diff.status, 'REVIEW');
});
