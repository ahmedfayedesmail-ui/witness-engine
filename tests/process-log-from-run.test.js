import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProcessEventLogFromRun, ProcessRunAdapterError, PROCESS_RUN_ADAPTER_SCHEMA } from '../src/process-log-from-run.js';
import { analyzeProcessEventLog, PROCESS_EVENT_LOG_SCHEMA } from '../src/process-mining.js';

function scanResult(pages, extra = {}) {
  return { schema: 'witness-scan.v5', runId: 'scan-001', pages, ...extra };
}
function transition(persona, observedAt, extra = {}) {
  return {
    persona,
    from: 'https://app.example.test/account?token=DO_NOT_COPY',
    action: { kind: 'link-navigation', text: 'Open account', href: '/account?token=DO_NOT_COPY' },
    status: 'observed',
    observedAt,
    ...extra
  };
}

test('adapts explicitly timestamped WITNESS transitions to a canonical event log', () => {
  const result = scanResult([
    { persona: 'customer', transitions: [transition('customer', '2026-06-01T10:00:00.100Z')] },
    { persona: 'admin', transitions: [transition('admin', '2026-06-01T10:00:02.100Z', { action: { kind: 'button' } })] }
  ]);
  const log = buildProcessEventLogFromRun(result);
  assert.equal(log.schema, PROCESS_EVENT_LOG_SCHEMA);
  assert.equal(log.source.adapterSchema, PROCESS_RUN_ADAPTER_SCHEMA);
  assert.equal(log.extraction.status, 'complete');
  assert.equal(log.events.length, 2);
  assert.equal(log.events[0].timestamp, '2026-06-01T10:00:00.100Z');
  assert.notEqual(log.events[0].caseId, log.events[1].caseId);
  assert.equal(log.events[0].activity, 'journey-action:link-navigation:observed');
  assert.equal(JSON.stringify(log).includes('DO_NOT_COPY'), false);
});

test('does not synthesize transition timestamps from run-level timestamps or adapter wall clock', () => {
  const log = buildProcessEventLogFromRun(scanResult([
    { persona: 'customer', transitions: [transition('customer', undefined)] }
  ], { observedAt: '2026-06-01T10:00:00.000Z', finishedAt: '2026-06-01T10:00:05.000Z' }));
  assert.equal(log.events[0].timestamp, null);
  assert.equal(log.extraction.status, 'incomplete');
  assert.equal(log.extraction.missingObservationTimestampCount, 1);
  const analysis = analyzeProcessEventLog(log);
  assert.equal(analysis.comparable, false);
  assert.ok(analysis.dataQuality.issueCodes.includes('TIMESTAMP_MISSING_OR_INVALID'));
});

test('does not mistake nested observation or after-state timestamps for observation-boundary time', () => {
  const log = buildProcessEventLogFromRun(scanResult([
    { persona: 'customer', transitions: [{
      persona: 'customer', status: 'observed',
      observation: { observedAt: '2026-06-01T10:00:00Z' },
      after: { observedAt: '2026-06-01T10:00:00Z', timestamp: '2026-06-01T10:00:00Z' }
    }] }
  ]));
  assert.equal(log.events[0].timestamp, null);
  assert.equal(log.events[0].sourceRef.timestampField, null);
  assert.equal(log.extraction.status, 'incomplete');
});

test('preserves malformed explicit timestamps for downstream quality rejection', () => {
  const log = buildProcessEventLogFromRun(scanResult([
    { persona: 'customer', transitions: [transition('customer', '2026-02-30T10:00:00Z')] }
  ]));
  assert.equal(log.events[0].timestamp, '2026-02-30T10:00:00Z');
  assert.equal(log.extraction.status, 'incomplete');
  const analysis = analyzeProcessEventLog(log);
  assert.equal(analysis.comparable, false);
  assert.ok(analysis.dataQuality.issueCodes.includes('TIMESTAMP_MISSING_OR_INVALID'));
});

test('keeps source references and preserves only explicit source sequence', () => {
  const log = buildProcessEventLogFromRun(scanResult([
    { persona: 'customer', transitions: [transition('customer', '2026-06-01T10:00:00Z', { observedSequence: 8 })] }
  ]));
  assert.deepEqual(log.events[0].sourceRef, {
    runId: 'scan-001', pageIndex: 0, transitionIndex: 0, persona: 'customer', timestampField: 'transition.observedAt'
  });
  assert.equal(log.events[0].sequence, 8);
});

test('is deterministic for the same source run', () => {
  const result = scanResult([
    { persona: 'customer', transitions: [transition('customer', '2026-06-01T10:00:00Z'), transition('customer', '2026-06-01T10:00:01Z')] }
  ]);
  assert.deepEqual(buildProcessEventLogFromRun(result), buildProcessEventLogFromRun(result));
});

test('fails closed on unsupported scan schemas and malformed source structures', () => {
  assert.throws(() => buildProcessEventLogFromRun({ schema: 'unknown', runId: 'x', pages: [] }),
    (error) => error instanceof ProcessRunAdapterError && error.code === 'WITNESS_RUN_SCHEMA_UNSUPPORTED');
  assert.throws(() => buildProcessEventLogFromRun({ schema: 'witness-scan.v5', runId: 'x', pages: {} }),
    (error) => error instanceof ProcessRunAdapterError && error.code === 'WITNESS_RUN_PAGES_INVALID');
  assert.throws(() => buildProcessEventLogFromRun(scanResult([{ persona: 'customer', transitions: {} }])),
    (error) => error instanceof ProcessRunAdapterError && error.code === 'WITNESS_RUN_TRANSITIONS_INVALID');
});

test('does not invent an activity label from URLs or page addresses', () => {
  const log = buildProcessEventLogFromRun(scanResult([
    { persona: 'customer', url: 'https://secret.example/path?key=secret', transitions: [transition('customer', '2026-06-01T10:00:00Z')] }
  ]));
  assert.equal(log.events[0].activity, 'journey-action:link-navigation:observed');
  assert.equal(JSON.stringify(log.events[0]).includes('secret.example'), false);
  assert.equal(JSON.stringify(log.events[0]).includes('DO_NOT_COPY'), false);
});


test('rejects an invalid run-level observedAt instead of silently erasing it', () => {
  assert.throws(() => buildProcessEventLogFromRun(scanResult([], { observedAt: 'not-a-time' })),
    (error) => error instanceof ProcessRunAdapterError && error.code === 'WITNESS_RUN_OBSERVED_AT_INVALID');
});

test('preserves empty-run diagnostics and never describes an empty log as complete', () => {
  const log = buildProcessEventLogFromRun(scanResult([]));
  assert.equal(log.extraction.status, 'incomplete');
  assert.equal(log.extraction.eventCount, 0);
  assert.ok(log.extraction.warnings.some((warning) => warning.includes('No transitions')));
  assert.equal(analyzeProcessEventLog(log).comparable, false);
});

test('only observation-specific sequence values disambiguate equal timestamps', () => {
  const ambiguous = buildProcessEventLogFromRun(scanResult([
    { persona: 'customer', transitions: [
      transition('customer', '2026-06-01T10:00:00Z'),
      transition('customer', '2026-06-01T10:00:00Z', { sequence: 1 })
    ] }
  ]));
  assert.equal(analyzeProcessEventLog(ambiguous).comparable, false);
  const ordered = buildProcessEventLogFromRun(scanResult([
    { persona: 'customer', transitions: [
      transition('customer', '2026-06-01T10:00:00Z', { observedSequence: 3 }),
      transition('customer', '2026-06-01T10:00:00Z', { observedSequence: 4 })
    ] }
  ]));
  assert.equal(analyzeProcessEventLog(ordered).comparable, true);
});

test('end-to-end: timestamped WITNESS exploration log becomes comparable analysis and can seed a baseline', async () => {
  const { createInitialProcessBaseline, appendProcessBaseline } = await import('../src/process-baseline.js');
  const run1 = scanResult([{ persona: 'customer', transitions: [
    transition('customer', '2026-06-01T10:00:00Z', { observedSequence: 0 }),
    transition('customer', '2026-06-01T10:00:01Z', { observedSequence: 1, action: { kind: 'button' } })
  ] }]);
  const run2 = scanResult([{ persona: 'customer', transitions: [
    transition('customer', '2026-06-02T10:00:00Z', { observedSequence: 0 }),
    transition('customer', '2026-06-02T10:00:01Z', { observedSequence: 1, action: { kind: 'button' } }),
    transition('customer', '2026-06-02T10:00:02Z', { observedSequence: 2, action: { kind: 'form-submit' } })
  ] }], { runId: 'scan-002' });
  const a1 = analyzeProcessEventLog(buildProcessEventLogFromRun(run1));
  const a2 = analyzeProcessEventLog(buildProcessEventLogFromRun(run2));
  assert.equal(a1.comparable, true);
  assert.equal(a2.comparable, true);
  const baseline = createInitialProcessBaseline(a1);
  const next = appendProcessBaseline(baseline, a2);
  assert.equal(next.baselineRunId, a1.runId);
  assert.equal(next.runs.length, 2);
  assert.equal(next.runs[1].comparison.status, 'COMPARABLE');
});

test('unique observation sequence preserves ordering across distinct page records when timestamps tie', () => {
  const timestamp = '2026-06-01T10:00:00.000Z';
  const log = buildProcessEventLogFromRun(scanResult([
    { persona: 'customer', transitions: [transition('customer', timestamp, { observedSequence: 10 })] },
    { persona: 'customer', transitions: [transition('customer', timestamp, { observedSequence: 11 })] }
  ]));
  const analysis = analyzeProcessEventLog(log);
  assert.equal(analysis.comparable, true);
  assert.equal(analysis.dataQuality.issueCodes.includes('AMBIGUOUS_EVENT_ORDER'), false);
});

test('duplicate observation sequence across page records is rejected as ambiguous ordering', () => {
  const timestamp = '2026-06-01T10:00:00.000Z';
  const log = buildProcessEventLogFromRun(scanResult([
    { persona: 'customer', transitions: [transition('customer', timestamp, { observedSequence: 10 })] },
    { persona: 'customer', transitions: [transition('customer', timestamp, { observedSequence: 10 })] }
  ]));
  const analysis = analyzeProcessEventLog(log);
  assert.equal(analysis.comparable, false);
  assert.equal(analysis.dataQuality.issueCodes.includes('AMBIGUOUS_EVENT_ORDER'), true);
});
