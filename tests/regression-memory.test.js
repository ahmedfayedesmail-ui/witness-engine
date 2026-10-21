import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRegressionSnapshot,
  compareRegressionRuns,
  evaluateCriticalWorkflowRun,
  buildRegressionTimeline,
  normalizeCriticalWorkflows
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

const guestStep = (route, id) => ({ ...(id === undefined ? {} : { id }), persona: 'guest', route });

test('Critical workflow normalization rejects duplicate step ids within a workflow', () => {
  assert.throws(
    () => normalizeCriticalWorkflows([{ id: 'wf', steps: [guestStep('/a', 'open'), guestStep('/b', 'open')] }]),
    /step 2 id open is duplicated/
  );
});

test('Critical workflow normalization rejects duplicate workflow ids', () => {
  assert.throws(
    () => normalizeCriticalWorkflows([
      { id: 'wf', steps: [guestStep('/a', 'one')] },
      { id: 'wf', steps: [guestStep('/b', 'two')] }
    ]),
    /Critical workflow id wf is duplicated/
  );
});

test('Critical workflow duplicate detection applies to normalized ids', () => {
  // A numeric id and its string form are the same normalized id.
  assert.throws(
    () => normalizeCriticalWorkflows([{ id: 'wf', steps: [guestStep('/a', 1), guestStep('/b', '1')] }]),
    /is duplicated/
  );
  assert.throws(
    () => normalizeCriticalWorkflows([
      { id: 7, steps: [guestStep('/a', 'one')] },
      { id: '7', steps: [guestStep('/b', 'two')] }
    ]),
    /Critical workflow id 7 is duplicated/
  );
  // An explicit id that collides with the generated default id of a later step is rejected too.
  assert.throws(
    () => normalizeCriticalWorkflows([{ id: 'wf', steps: [guestStep('/a', 'wf-step-2'), guestStep('/b')] }]),
    /step 2 id wf-step-2 is duplicated/
  );
});

test('Critical workflow evaluation fails closed on duplicate ids instead of colliding results', () => {
  assert.throws(
    () => evaluateCriticalWorkflowRun({ routes: [] }, [{ id: 'wf', steps: [guestStep('/a', 'same'), guestStep('/b', 'same')] }]),
    /is duplicated/
  );
});

test('Critical workflow normalization still accepts unique ids and the same step id in different workflows', () => {
  const normalized = normalizeCriticalWorkflows([
    { id: 'first', steps: [guestStep('/a', 'open'), guestStep('/b')] },
    { id: 'second', steps: [guestStep('/c', 'open')] }
  ]);
  assert.deepEqual(normalized.map(workflow => workflow.id), ['first', 'second']);
  assert.deepEqual(normalized[0].steps.map(step => step.id), ['open', 'first-step-2']);
  assert.deepEqual(normalized[1].steps.map(step => step.id), ['open']);
});
