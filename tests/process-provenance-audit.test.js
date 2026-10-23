import test from 'node:test';
import assert from 'node:assert/strict';
import { auditProcessRunEventLog, PROCESS_PROVENANCE_AUDIT_SCHEMA } from '../src/process-provenance-audit.js';
import { buildProcessEventLogFromRun } from '../src/process-log-from-run.js';
import { listNativeProcessCapabilities } from '../src/process-engine-contract.js';

function transition(persona, observedAt, observedSequence, extra = {}) {
  return { persona, status: 'observed', observedAt, observedSequence, action: { kind: 'link-navigation' }, ...extra };
}
function run(pages = [{ persona: 'customer', transitions: [
  transition('customer', '2026-06-01T10:00:00.000Z', 0),
  transition('customer', '2026-06-01T10:00:01.000Z', 1, { action: { kind: 'button' } })
]}], extra = {}) {
  return { schema: 'witness-scan.v5', runId: 'audit-run-001', pages, ...extra };
}

test('audit confirms exact deterministic event-log derivation and baseline eligibility', () => {
  const source = run();
  const log = buildProcessEventLogFromRun(source);
  const audit = auditProcessRunEventLog({ runResult: source, eventLog: log });
  assert.equal(audit.schema, PROCESS_PROVENANCE_AUDIT_SCHEMA);
  assert.equal(audit.integrityStatus, 'CONSISTENT');
  assert.equal(audit.eligibleForBaseline, true);
  assert.equal(audit.expectedEventCount, 2);
  assert.equal(audit.suppliedEventCount, 2);
  assert.equal(audit.semantics.sourceScope, 'witness-exploration-session');
  assert.equal(audit.semantics.businessProcessConformanceEligible, false);
  assert.match(audit.semantics.note, /not a reconstructed ERP\/customer business-case history/);
  assert.match(audit.sourceFingerprint, /^[a-f0-9]{64}$/);
  assert.match(audit.expectedEventLogFingerprint, /^[a-f0-9]{64}$/);
});

test('audit detects edited timestamps without exposing the original or supplied values', () => {
  const source = run();
  const log = buildProcessEventLogFromRun(source);
  log.events[0].timestamp = '2026-06-01T10:59:59.000Z';
  const audit = auditProcessRunEventLog({ runResult: source, eventLog: log });
  assert.equal(audit.integrityStatus, 'MISMATCH');
  assert.equal(audit.eligibleForBaseline, false);
  assert.ok(audit.differences.some((difference) => difference.path === '$.events[0].timestamp' && difference.code === 'VALUE_MISMATCH'));
  assert.equal(JSON.stringify(audit).includes('2026-06-01T10:59:59.000Z'), false);
});

test('audit detects dropped and injected events and reports structure paths', () => {
  const source = run();
  const log = buildProcessEventLogFromRun(source);
  log.events.pop();
  const audit = auditProcessRunEventLog({ runResult: source, eventLog: log });
  assert.equal(audit.integrityStatus, 'MISMATCH');
  assert.ok(audit.differences.some((difference) => difference.path === '$.events.length'));
  const injected = buildProcessEventLogFromRun(source);
  injected.events.push({ caseId: 'fake-case', activity: 'invented', timestamp: '2026-06-01T10:00:02Z' });
  assert.equal(auditProcessRunEventLog({ runResult: source, eventLog: injected }).integrityStatus, 'MISMATCH');
});

test('audit detects changes to source pointers and sequence metadata', () => {
  const source = run();
  const log = buildProcessEventLogFromRun(source);
  log.events[0].sourceRef.transitionIndex = 99;
  log.events[0].sequence = 8;
  const audit = auditProcessRunEventLog({ runResult: source, eventLog: log });
  assert.equal(audit.integrityStatus, 'MISMATCH');
  assert.ok(audit.differences.some((difference) => difference.path === '$.events[0].sourceRef.transitionIndex'));
  assert.ok(audit.differences.some((difference) => difference.path === '$.events[0].sequence'));
});

test('audit verifies faithful but incomplete logs without calling them baseline-eligible', () => {
  const source = run([{ persona: 'customer', transitions: [transition('customer', null, 0)] }]);
  const log = buildProcessEventLogFromRun(source);
  const audit = auditProcessRunEventLog({ runResult: source, eventLog: log });
  assert.equal(audit.integrityStatus, 'CONSISTENT');
  assert.equal(audit.eligibleForBaseline, false);
  assert.equal(audit.extraction.status, 'incomplete');
  assert.match(audit.limitations.join(' '), /must not seed or extend a process baseline/);
});

test('audit rejects duplicate, invalid or non-monotonic source observation sequences for baseline use', () => {
  const source = run([{ persona: 'customer', transitions: [
    transition('customer', '2026-06-01T10:00:00.000Z', 0),
    transition('customer', '2026-06-01T10:00:01.000Z', 0)
  ] }]);
  const log = buildProcessEventLogFromRun(source);
  const audit = auditProcessRunEventLog({ runResult: source, eventLog: log });
  assert.equal(audit.integrityStatus, 'CONSISTENT');
  assert.equal(audit.eligibleForBaseline, false);
  assert.ok(audit.sourceSequenceAudit.issues.some((issue) => issue.code === 'OBSERVED_SEQUENCE_DUPLICATE'));
  const nonMonotonic = run([{ persona: 'customer', transitions: [
    transition('customer', '2026-06-01T10:00:00.000Z', 4),
    transition('customer', '2026-06-01T10:00:01.000Z', 2)
  ] }]);
  const sequenceAudit = auditProcessRunEventLog({ runResult: nonMonotonic, eventLog: buildProcessEventLogFromRun(nonMonotonic) });
  assert.ok(sequenceAudit.sourceSequenceAudit.issues.some((issue) => issue.code === 'OBSERVED_SEQUENCE_NON_MONOTONIC'));
  assert.equal(sequenceAudit.eligibleForBaseline, false);
  const nullSequence = run([{ persona: 'customer', transitions: [
    { persona: 'customer', status: 'observed', observedAt: '2026-06-01T10:00:00.000Z', observedSequence: null, action: { kind: 'button' } }
  ] }]);
  const nullAudit = auditProcessRunEventLog({ runResult: nullSequence, eventLog: buildProcessEventLogFromRun(nullSequence) });
  assert.ok(nullAudit.sourceSequenceAudit.issues.some((issue) => issue.code === 'OBSERVED_SEQUENCE_INVALID'));
  assert.equal(nullAudit.eligibleForBaseline, false);
});

test('audit never turns unsupported or invalid source runs into trusted derivative logs', () => {
  const audit = auditProcessRunEventLog({ runResult: { schema: 'unknown', runId: 'x', pages: [] }, eventLog: { schema: 'x', events: [] } });
  assert.equal(audit.integrityStatus, 'INVALID_SOURCE');
  assert.equal(audit.eligibleForBaseline, false);
  assert.equal(audit.error.code, 'WITNESS_RUN_SCHEMA_UNSUPPORTED');
});

test('audit fingerprints and result are deterministic for identical artifacts', () => {
  const source = run();
  const log = buildProcessEventLogFromRun(source);
  assert.deepEqual(auditProcessRunEventLog({ runResult: source, eventLog: log }), auditProcessRunEventLog({ runResult: source, eventLog: log }));
});

test('audit is bounded and never returns raw event values in differences', () => {
  const source = run();
  const log = buildProcessEventLogFromRun(source);
  log.events[0].activity = 'PRIVATE_CUSTOMER_DATA';
  const audit = auditProcessRunEventLog({ runResult: source, eventLog: log });
  assert.equal(JSON.stringify(audit).includes('PRIVATE_CUSTOMER_DATA'), false);
});

test('engine capability contract advertises provenance and semantic-scope guards', () => {
  const capabilities = listNativeProcessCapabilities();
  assert.ok(capabilities.includes('witness-run.provenance-derivation-audit'));
  assert.ok(capabilities.includes('witness-run.semantic-scope-guard'));
});

test('audit caps the number of structural differences returned', () => {
  const transitions = Array.from({ length: 130 }, (_, index) => transition('customer', new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(), index));
  const source = run([{ persona: 'customer', transitions }]);
  const log = buildProcessEventLogFromRun(source);
  for (const event of log.events) event.activity = `changed-${event.sequence}`;
  const audit = auditProcessRunEventLog({ runResult: source, eventLog: log });
  assert.equal(audit.integrityStatus, 'MISMATCH');
  assert.equal(audit.differences.length, 100);
  assert.equal(audit.differencesTruncated, true);
});
