import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeProcessEventLog,
  ProcessMiningError,
  PROCESS_EVENT_LOG_SCHEMA,
  PROCESS_ANALYSIS_SCHEMA,
  MAX_PROCESS_EVENTS
} from '../src/process-mining.js';
import { createInitialProcessBaseline, appendProcessBaseline, compareToProcessBaseline } from '../src/process-baseline.js';

function log(events, extra = {}) {
  return { schema: PROCESS_EVENT_LOG_SCHEMA, runId: 'run-1', events, ...extra };
}
function event(caseId, activity, timestamp, extra = {}) {
  return { caseId, activity, timestamp, ...extra };
}

const sampleEvents = [
  event('case-2', 'Create', '2026-01-02T10:00:00Z', { eventId: 'e4' }),
  event('case-1', 'Create', '2026-01-01T09:00:00Z', { eventId: 'e1' }),
  event('case-1', 'Approve', '2026-01-01T09:02:00Z', { eventId: 'e2' }),
  event('case-1', 'Pay', '2026-01-01T09:05:00Z', { eventId: 'e3' }),
  event('case-2', 'Cancel', '2026-01-02T10:03:00Z', { eventId: 'e5' })
];

test('analyzes CAT-shaped event logs into canonical process analysis', () => {
  const result = analyzeProcessEventLog(log(sampleEvents));
  assert.equal(result.schema, PROCESS_ANALYSIS_SCHEMA);
  assert.equal(result.status, 'complete');
  assert.equal(result.comparable, true);
  assert.deepEqual(result.summary, {
    totalCases: 2,
    totalEvents: 5,
    activityCount: 4,
    variantCount: 2,
    transitionCount: 3,
    repeatedActivityOccurrences: 0,
    casesWithRepeatedActivities: 0,
    directSelfLoopTransitions: 0
  });
  assert.equal(result.variants.reduce((sum, variant) => sum + variant.frequency, 0), 2);
});

test('orders events by explicit timestamps, independent of input record order', () => {
  const a = analyzeProcessEventLog(log(sampleEvents));
  const b = analyzeProcessEventLog(log([...sampleEvents].reverse()));
  assert.deepEqual(a.variants, b.variants);
  assert.deepEqual(a.processModel, b.processModel);
  assert.deepEqual(a.performance, b.performance);
});

test('does not fabricate run observation time', () => {
  const result = analyzeProcessEventLog(log(sampleEvents));
  assert.equal(result.observedAt, null);
});

test('preserves supplied analysis provenance time only when provided', () => {
  const result = analyzeProcessEventLog(log(sampleEvents, { observedAt: '2026-01-03T12:00:00Z' }));
  assert.equal(result.observedAt, '2026-01-03T12:00:00Z');
});

test('computes throughput and inter-event wait metrics deterministically', () => {
  const result = analyzeProcessEventLog(log(sampleEvents));
  assert.deepEqual(result.performance.cycleTime, {
    sampleCount: 2, minMs: 180000, maxMs: 300000, meanMs: 240000,
    p50Ms: 180000, p90Ms: 300000, p95Ms: 300000, p99Ms: 300000
  });
  assert.equal(result.performance.interEventWaitingTime.sampleCount, 3);
  assert.equal(result.performance.interEventWaitingTime.minMs, 120000);
  assert.equal(result.performance.interEventWaitingTime.maxMs, 180000);
});

test('discovers repeated activities and direct self-loop transitions', () => {
  const result = analyzeProcessEventLog(log([
    event('case-a', 'Open', '2026-02-01T00:00:00Z'),
    event('case-a', 'Review', '2026-02-01T00:01:00Z'),
    event('case-a', 'Review', '2026-02-01T00:02:00Z'),
    event('case-a', 'Open', '2026-02-01T00:03:00Z')
  ]));
  assert.equal(result.summary.repeatedActivityOccurrences, 2);
  assert.equal(result.summary.casesWithRepeatedActivities, 1);
  assert.equal(result.summary.directSelfLoopTransitions, 1);
  assert.ok(result.processModel.transitions.some((edge) => edge.from === 'Review' && edge.to === 'Review'));
});

test('calculates per-transition waiting-time summaries', () => {
  const result = analyzeProcessEventLog(log([
    event('c1', 'A', '2026-03-01T00:00:00Z'),
    event('c1', 'B', '2026-03-01T00:01:00Z'),
    event('c2', 'A', '2026-03-02T00:00:00Z'),
    event('c2', 'B', '2026-03-02T00:04:00Z')
  ]));
  const edge = result.processModel.transitions.find((item) => item.from === 'A' && item.to === 'B');
  assert.equal(edge.frequency, 2);
  assert.equal(edge.caseCount, 2);
  assert.equal(edge.waitingTime.minMs, 60000);
  assert.equal(edge.waitingTime.maxMs, 240000);
});

test('marks missing required fields as incomplete rather than silently claiming comparability', () => {
  const result = analyzeProcessEventLog(log([
    event('c1', 'A', '2026-01-01T00:00:00Z'),
    { caseId: 'c1', activity: '', timestamp: '2026-01-01T00:01:00Z' }
  ]));
  assert.equal(result.status, 'incomplete');
  assert.equal(result.comparable, false);
  assert.equal(result.dataQuality.rejectedEventCount, 1);
  assert.ok(result.dataQuality.issueCodes.includes('ACTIVITY_MISSING_OR_INVALID'));
  assert.throws(() => createInitialProcessBaseline(result), (error) => error.code === 'BASELINE_SCHEMA_INVALID' || error.code === 'PROCESS_ANALYSIS_INCOMPLETE');
});

test('rejects timezone-naive timestamps as data-quality issues', () => {
  const result = analyzeProcessEventLog(log([event('c1', 'A', '2026-01-01T10:00:00')]));
  assert.equal(result.status, 'incomplete');
  assert.ok(result.dataQuality.issueCodes.includes('TIMESTAMP_MISSING_OR_INVALID'));
});

test('rejects impossible timestamps as data-quality issues', () => {
  const result = analyzeProcessEventLog(log([event('c1', 'A', '2026-13-45T10:00:00Z')]));
  assert.equal(result.comparable, false);
  assert.ok(result.dataQuality.issueCodes.includes('TIMESTAMP_MISSING_OR_INVALID'));
});

test('marks equal-time events without unique source sequence as ordering-ambiguous', () => {
  const result = analyzeProcessEventLog(log([
    event('c1', 'B', '2026-01-01T00:00:00Z', { eventId: 'b' }),
    event('c1', 'A', '2026-01-01T00:00:00Z', { eventId: 'a' })
  ]));
  assert.equal(result.comparable, false);
  assert.equal(result.dataQuality.orderingAmbiguous, true);
  assert.ok(result.dataQuality.issueCodes.includes('AMBIGUOUS_EVENT_ORDER'));
});

test('uses a unique supplied sequence to disambiguate same-time events', () => {
  const result = analyzeProcessEventLog(log([
    event('c1', 'B', '2026-01-01T00:00:00Z', { sequence: 2 }),
    event('c1', 'A', '2026-01-01T00:00:00Z', { sequence: 1 })
  ]));
  assert.equal(result.comparable, true);
  assert.deepEqual(result.variants[0].activities, ['A', 'B']);
});

test('marks duplicate event IDs incomplete and counts the rejected duplicate', () => {
  const result = analyzeProcessEventLog(log([
    event('c1', 'A', '2026-01-01T00:00:00Z', { eventId: 'same' }),
    event('c1', 'B', '2026-01-01T00:01:00Z', { eventId: 'same' })
  ]));
  assert.equal(result.comparable, false);
  assert.equal(result.dataQuality.rejectedEventCount, 1);
  assert.ok(result.dataQuality.issueCodes.includes('EVENT_ID_DUPLICATE'));
});

test('limits the event count before processing and does not truncate silently', () => {
  assert.throws(
    () => analyzeProcessEventLog(log([event('c1', 'A', '2026-01-01T00:00:00Z')]), { maxEvents: 0 }),
    (error) => error instanceof ProcessMiningError && error.code === 'EVENT_LIMIT_EXCEEDED'
  );
});

test('enforces variant limits without returning truncated output', () => {
  assert.throws(
    () => analyzeProcessEventLog(log([
      event('c1', 'A', '2026-01-01T00:00:00Z'),
      event('c2', 'B', '2026-01-01T00:00:00Z')
    ]), { maxVariants: 1 }),
    (error) => error.code === 'VARIANT_LIMIT_EXCEEDED'
  );
});

test('rejects malformed top-level schema and shape explicitly', () => {
  assert.throws(() => analyzeProcessEventLog({ events: [] }), (error) => error.code === 'EVENT_LOG_SCHEMA_INVALID');
  assert.throws(() => analyzeProcessEventLog({ schema: PROCESS_EVENT_LOG_SCHEMA, events: {} }), (error) => error.code === 'EVENT_LOG_EVENTS_INVALID');
});

test('invalid rows are visible in bounded data-quality issue reporting', () => {
  const events = Array.from({ length: 130 }, () => ({ caseId: '', activity: 'A', timestamp: 'bad' }));
  const result = analyzeProcessEventLog(log(events));
  assert.equal(result.dataQuality.issueCount, 261);
  assert.equal(result.dataQuality.issues.length, 100);
  assert.equal(result.dataQuality.issuesTruncated, true);
  assert.equal(result.dataQuality.rejectedEventCount, 130);
});

test('empty event log is incomplete and never appears comparable', () => {
  const result = analyzeProcessEventLog(log([]));
  assert.equal(result.status, 'incomplete');
  assert.equal(result.comparable, false);
  assert.equal(result.summary.totalEvents, 0);
  assert.ok(result.dataQuality.issueCodes.includes('NO_VALID_EVENTS'));
});

test('normalizes absolute-time differences with explicit offsets to deterministic order', () => {
  const result = analyzeProcessEventLog(log([
    event('c1', 'B', '2026-01-01T02:00:00+02:00'),
    event('c1', 'A', '2026-01-01T00:00:00Z')
  ]));
  assert.equal(result.comparable, false); // Equal instants without source sequence are ambiguous.
  assert.equal(result.dataQuality.orderingAmbiguous, true);
});

test('does not imply causal significance from transition or waiting metrics', () => {
  const result = analyzeProcessEventLog(log(sampleEvents));
  assert.ok(result.performance.measurementNotes.some((note) => note.includes('not causal evidence')));
});

test('rejects invalid max limits', () => {
  assert.throws(() => analyzeProcessEventLog(log(sampleEvents), { maxCases: -1 }), (error) => error.code === 'PROCESS_LIMIT_INVALID');
  assert.throws(() => analyzeProcessEventLog(log(sampleEvents), { maxVariants: 1.5 }), (error) => error.code === 'PROCESS_LIMIT_INVALID');
});

test('uses a stable variant identifier for the same activity sequence', () => {
  const a = analyzeProcessEventLog(log([event('c1', 'A', '2026-01-01T00:00:00Z'), event('c1', 'B', '2026-01-01T00:01:00Z')]));
  const b = analyzeProcessEventLog(log([event('c2', 'A', '2026-01-02T00:00:00Z'), event('c2', 'B', '2026-01-02T00:01:00Z')]));
  assert.equal(a.variants[0].variantId, b.variants[0].variantId);
});

test('rejects normalized calendar dates that JavaScript Date.parse might roll forward', () => {
  const result = analyzeProcessEventLog(log([event('c1', 'A', '2026-02-30T10:00:00Z')]));
  assert.equal(result.comparable, false);
  assert.ok(result.dataQuality.issueCodes.includes('TIMESTAMP_MISSING_OR_INVALID'));
});

test('reports all issue codes even when detailed issue records are capped', () => {
  const events = Array.from({ length: 120 }, () => ({ caseId: '', activity: '', timestamp: 'bad', sequence: -1 }));
  const result = analyzeProcessEventLog(log(events));
  assert.equal(result.dataQuality.issues.length, 100);
  assert.ok(result.dataQuality.issueCodes.includes('SEQUENCE_INVALID'));
  assert.ok(result.dataQuality.issueCodes.includes('CASE_ID_MISSING_OR_INVALID'));
  assert.ok(result.dataQuality.issueCodes.includes('ACTIVITY_MISSING_OR_INVALID'));
  assert.ok(result.dataQuality.issueCodes.includes('TIMESTAMP_MISSING_OR_INVALID'));
});


test('integration: event-log analysis feeds multi-run baselines using the original anchor', () => {
  const firstAnalysis = analyzeProcessEventLog(log([
    event('case-1', 'Create', '2026-04-01T10:00:00Z'),
    event('case-1', 'Approve', '2026-04-01T10:02:00Z'),
    event('case-2', 'Create', '2026-04-02T10:00:00Z'),
    event('case-2', 'Approve', '2026-04-02T10:03:00Z')
  ]));
  const secondAnalysis = analyzeProcessEventLog(log([
    event('case-3', 'Create', '2026-04-03T10:00:00Z'),
    event('case-3', 'Pay', '2026-04-03T10:02:00Z')
  ], { runId: 'run-2' }));
  const thirdAnalysis = analyzeProcessEventLog(log([
    event('case-4', 'Create', '2026-04-04T10:00:00Z'),
    event('case-4', 'Cancel', '2026-04-04T10:04:00Z')
  ], { runId: 'run-3' }));

  const initial = createInitialProcessBaseline(firstAnalysis);
  const withSecond = appendProcessBaseline(initial, secondAnalysis);
  const withThird = appendProcessBaseline(withSecond, thirdAnalysis);
  const thirdComparison = compareToProcessBaseline(withThird, thirdAnalysis);

  assert.equal(withThird.baselineRunId, 'run-1');
  assert.equal(withThird.runs[1].comparison.baselineRunId, 'run-1');
  assert.equal(withThird.runs[2].comparison.baselineRunId, 'run-1');
  assert.equal(thirdComparison.baselineRunId, 'run-1');
  assert.ok(thirdComparison.entries.some((entry) => entry.driftTypes.includes('NEW_VARIANT')));
});
