import test from 'node:test';
import assert from 'node:assert/strict';
import { checkProcessConformance, PROCESS_REFERENCE_MODEL_SCHEMA } from '../src/process-conformance.js';
import { PROCESS_EVENT_LOG_SCHEMA } from '../src/process-mining.js';

function log(traces, { runId = 'conformance-run' } = {}) {
  const base = Date.parse('2026-01-01T10:00:00Z');
  const events = [];
  let sequence = 0;
  for (const [caseId, activities] of Object.entries(traces)) {
    activities.forEach((activity, index) => events.push({ caseId, activity, timestamp: new Date(base + (index * 60_000)).toISOString(), eventId: `event-${sequence}`, sequence: sequence++ }));
  }
  return { schema: PROCESS_EVENT_LOG_SCHEMA, runId, events };
}
function model(overrides = {}) {
  return {
    schema: PROCESS_REFERENCE_MODEL_SCHEMA,
    modelId: 'order-happy-path-v1',
    activities: ['Create', 'Approve', 'Ship', 'Cancel'],
    transitions: [{ from: 'Create', to: 'Approve' }, { from: 'Approve', to: 'Ship' }, { from: 'Create', to: 'Cancel' }],
    startActivities: ['Create'],
    endActivities: ['Ship', 'Cancel'],
    ...overrides
  };
}

test('reports conforming paths against explicitly allowed transitions and boundaries', () => {
  const report = checkProcessConformance(log({ 'case-1': ['Create', 'Approve', 'Ship'], 'case-2': ['Create', 'Cancel'] }), model());
  assert.equal(report.status, 'CONFORMANT');
  assert.equal(report.comparable, true);
  assert.equal(report.summary.conformanceRate, 1);
  assert.equal(report.summary.conformingCaseCount, 2);
  assert.equal(report.deviations.length, 0);
});

test('identifies skipped/out-of-order transitions, unknown activities and invalid boundaries', () => {
  const report = checkProcessConformance(log({ 'case-1': ['Approve', 'Create', 'Created by robot', 'Ship'] }), model());
  assert.equal(report.status, 'DEVIATIONS_FOUND');
  assert.equal(report.summary.deviatingCaseCount, 1);
  const codes = report.deviations.map((item) => item.code);
  assert.ok(codes.includes('INVALID_START_ACTIVITY'));
  assert.ok(codes.includes('UNKNOWN_ACTIVITY'));
  assert.ok(codes.includes('TRANSITION_NOT_ALLOWED'));
  assert.ok(codes.includes('INVALID_END_ACTIVITY') === false, 'Ship is an allowed end activity');
});

test('single-event case checks both start and end constraints', () => {
  const report = checkProcessConformance(log({ 'case-1': ['Create'] }), model());
  assert.ok(report.deviations.some((item) => item.code === 'INVALID_END_ACTIVITY'));
});

test('an incomplete or tie-ambiguous event log never receives a conformance pass', () => {
  const input = { schema: PROCESS_EVENT_LOG_SCHEMA, events: [
    { caseId: 'c', activity: 'Create', timestamp: '2026-01-01T10:00:00Z' },
    { caseId: 'c', activity: 'Approve', timestamp: '2026-01-01T10:00:00Z' }
  ] };
  const report = checkProcessConformance(input, model());
  assert.equal(report.status, 'NON_COMPARABLE');
  assert.equal(report.comparable, false);
  assert.equal(report.summary, null);
});

test('reference model requires declared transition endpoints and boundaries', () => {
  assert.throws(() => checkProcessConformance(log({ c: ['Create', 'Ship'] }), model({ transitions: [{ from: 'Create', to: 'Unknown' }] })), { code: 'REFERENCE_MODEL_TRANSITION_ACTIVITY_UNKNOWN' });
  assert.throws(() => checkProcessConformance(log({ c: ['Create'] }), model({ startActivities: [] })), { code: 'REFERENCE_MODEL_BOUNDARIES_INVALID' });
  assert.throws(() => checkProcessConformance(log({ c: ['Create'] }), { schema: 'wrong' }), { code: 'REFERENCE_MODEL_SCHEMA_INVALID' });
});

test('fails when reference model IDs or transitions are duplicated', () => {
  assert.throws(() => checkProcessConformance(log({ c: ['Create'] }), model({ activities: ['Create', 'Create'] })), { code: 'REFERENCE_MODEL_ACTIVITY_DUPLICATE' });
  assert.throws(() => checkProcessConformance(log({ c: ['Create'] }), model({ transitions: [{ from: 'Create', to: 'Cancel' }, { from: 'Create', to: 'Cancel' }] })), { code: 'REFERENCE_MODEL_TRANSITION_DUPLICATE' });
});

test('deviation details are capped but aggregate counts remain truthful', () => {
  const report = checkProcessConformance(log({ 'case-1': ['Approve', 'Cancel', 'Ship'] }), model(), { maxDeviations: 1 });
  assert.equal(report.summary.deviationCount, report.summary.deviationCounts.reduce((sum, item) => sum + item.count, 0));
  assert.equal(report.deviations.length, 1);
  assert.equal(report.summary.deviationsTruncated, true);
});

test('does not claim Petri-net token replay or causal inference', () => {
  const report = checkProcessConformance(log({ c: ['Create', 'Approve', 'Ship'] }), model());
  assert.ok(report.limitations.some((item) => item.includes('Petri-net token replay')));
  assert.ok(report.limitations.some((item) => item.includes('causal inference')));
});
