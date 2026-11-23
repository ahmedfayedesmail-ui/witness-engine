import test from 'node:test';
import assert from 'node:assert/strict';
import { assessProcessReadiness, PROCESS_READINESS_SCHEMA } from '../src/process-readiness.js';
import { PROCESS_EVENT_LOG_SCHEMA } from '../src/process-mining.js';

const referenceModel = {
  schema: 'witness-process-reference-model.v1', modelId: 'orders-v1',
  activities: ['Create', 'Approve', 'Ship', 'Cancel'],
  transitions: [
    { from: 'Create', to: 'Approve' }, { from: 'Approve', to: 'Ship' }, { from: 'Create', to: 'Cancel' }
  ],
  startActivities: ['Create'], endActivities: ['Ship', 'Cancel']
};

function makeLog({ cases = 12, missingStartCases = [], badTransitionCases = [], runId = 'readiness-fixture', source = true } = {}) {
  const events = [];
  const base = Date.parse('2026-01-01T00:00:00Z');
  for (let index = 0; index < cases; index += 1) {
    const caseId = `sensitive-case-${index + 1}`;
    const first = missingStartCases.includes(index) ? 'Approve' : 'Create';
    const middle = badTransitionCases.includes(index) ? 'Cancel' : 'Approve';
    const activities = first === 'Approve' ? ['Approve', 'Ship'] : [first, middle, 'Ship'];
    for (let step = 0; step < activities.length; step += 1) {
      events.push({
        eventId: `${runId}-event-${index}-${step}`,
        caseId,
        activity: activities[step],
        timestamp: new Date(base + index * 86_400_000 + step * 60_000).toISOString(),
        sequence: step
      });
    }
  }
  return {
    schema: PROCESS_EVENT_LOG_SCHEMA, runId,
    ...(source ? { source: { adapterSchema: 'test-adapter.v1', format: 'test', inputSha256: 'a'.repeat(64), semanticScope: 'test-fixture' } } : {}),
    extraction: { status: 'extracted' },
    events
  };
}

test('readiness marks structurally valid, sufficiently sampled data as exploratory-ready, never production-ready', () => {
  const report = assessProcessReadiness(makeLog());
  assert.equal(report.schema, PROCESS_READINESS_SCHEMA);
  assert.equal(report.status, 'READY_FOR_EXPLORATORY_ANALYSIS');
  assert.equal(report.analysisComparable, true);
  assert.equal(report.decision.exploratoryAnalysisAllowed, true);
  assert.equal(report.decision.automatedOperationalPatternInsightsAllowed, true);
  assert.equal(report.decision.productionReady, false);
  assert.equal(report.decision.endToEndLifecycleCompletenessEstablished, false);
  assert.equal(report.decision.endToEndCycleTimeClaimAllowed, false);
});

test('absence of reference model is explicitly unverified and does not claim lifecycle completeness', () => {
  const report = assessProcessReadiness(makeLog());
  assert.equal(report.lifecycleScope.status, 'UNVERIFIED');
  assert.ok(report.checks.some((check) => check.code === 'REFERENCE_MODEL_BOUNDARY_COVERAGE' && check.status === 'WARN'));
  assert.ok(report.checks.some((check) => check.code === 'LIFECYCLE_COMPLETENESS_LIMIT'));
  assert.equal(report.decision.endToEndCycleTimeClaimAllowed, false);
});

test('reference boundary coverage passes when every case matches declared start and end activities', () => {
  const report = assessProcessReadiness(makeLog(), { referenceModel });
  assert.equal(report.status, 'READY_FOR_EXPLORATORY_ANALYSIS');
  assert.equal(report.lifecycleScope.status, 'BOUNDARIES_MATCH_REFERENCE_MODEL');
  assert.equal(report.lifecycleScope.caseCount, 12);
  assert.equal(report.lifecycleScope.boundaryMatchingCaseCount, 12);
  assert.equal(report.lifecycleScope.boundaryCoverage, 1);
  assert.match(report.lifecycleScope.limitation, /not proof/i);
});

test('inadequate case-boundary coverage requires review instead of declaring readiness', () => {
  const report = assessProcessReadiness(makeLog({ missingStartCases: [0, 1] }), { referenceModel });
  assert.equal(report.status, 'REVIEW_REQUIRED');
  assert.equal(report.lifecycleScope.boundaryMatchingCaseCount, 10);
  assert.equal(report.lifecycleScope.boundaryCoverage, 10 / 12);
  assert.equal(report.decision.automatedOperationalPatternInsightsAllowed, false);
  assert.ok(report.nextActions.some((item) => item.code === 'REFERENCE_MODEL_BOUNDARY_COVERAGE'));
});

test('small sample requires review while keeping structural comparability separately represented', () => {
  const report = assessProcessReadiness(makeLog({ cases: 3 }), { minCases: 10 });
  assert.equal(report.analysisComparable, true);
  assert.equal(report.status, 'REVIEW_REQUIRED');
  assert.equal(report.decision.baselineComparisonEligible, true);
  assert.equal(report.decision.automatedOperationalPatternInsightsAllowed, false);
  assert.ok(report.checks.some((check) => check.code === 'EXPLORATORY_SAMPLE_SIZE' && check.status === 'WARN'));
});

test('non-comparable records block downstream conclusions even when counts are large enough', () => {
  const log = makeLog();
  log.events[0].timestamp = null;
  const report = assessProcessReadiness(log);
  assert.equal(report.status, 'BLOCKED_NON_COMPARABLE');
  assert.equal(report.analysisComparable, false);
  assert.equal(report.decision.exploratoryAnalysisAllowed, false);
  assert.equal(report.decision.automatedOperationalPatternInsightsAllowed, false);
  assert.equal(report.checks.find((check) => check.code === 'STRUCTURAL_DATA_QUALITY').status, 'BLOCK');
});

test('an extraction explicitly marked incomplete blocks use even when individual rows look valid', () => {
  const log = makeLog();
  log.extraction.status = 'incomplete';
  const report = assessProcessReadiness(log);
  assert.equal(report.status, 'BLOCKED_NON_COMPARABLE');
  assert.ok(report.checks.some((check) => check.code === 'STRUCTURAL_DATA_QUALITY' && check.status === 'BLOCK'));
});

test('missing source lineage is a warning rather than a fabricated provenance pass', () => {
  const report = assessProcessReadiness(makeLog({ source: false }));
  assert.equal(report.sourceLineage.metadataPresent, false);
  assert.equal(report.sourceLineage.authenticityVerified, false);
  assert.equal(report.sourceLineage.completenessVerified, false);
  assert.ok(report.checks.some((check) => check.code === 'SOURCE_LINEAGE_METADATA' && check.status === 'WARN'));
});

test('present source hash metadata is described as declared, not authenticated', () => {
  const report = assessProcessReadiness(makeLog());
  assert.equal(report.sourceLineage.inputSha256Declared, true);
  assert.equal(report.sourceLineage.authenticityVerified, false);
  assert.match(report.sourceLineage.note, /does not cryptographically authenticate/i);
});

test('a valid log with reference-model deviations is reported without calling the dataset defective', () => {
  const report = assessProcessReadiness(makeLog({ badTransitionCases: [0] }), { referenceModel });
  assert.ok(['READY_FOR_EXPLORATORY_ANALYSIS', 'REVIEW_REQUIRED'].includes(report.status));
  assert.equal(report.linkedReports.processConformanceStatus, 'DEVIATIONS_FOUND');
  assert.ok(report.checks.some((check) => check.code === 'REFERENCE_MODEL_CONFORMANCE' && check.status === 'WARN'));
  assert.equal(report.decision.businessProcessConformanceEvaluated, true);
});

test('readiness report does not disclose raw case identifiers', () => {
  const report = assessProcessReadiness(makeLog(), { referenceModel });
  assert.equal(JSON.stringify(report).includes('sensitive-case-'), false);
});

test('input fingerprint changes when event content changes and is deterministic for identical input', () => {
  const log = makeLog();
  assert.equal(assessProcessReadiness(log).input.inputFingerprint, assessProcessReadiness(log).input.inputFingerprint);
  const changed = structuredClone(log);
  changed.events[0].activity = 'Changed';
  assert.notEqual(assessProcessReadiness(log).input.inputFingerprint, assessProcessReadiness(changed).input.inputFingerprint);
});

test('Arabic and Spanish readiness messages are localized', () => {
  const ar = assessProcessReadiness(makeLog({ cases: 3 }), { locale: 'ar' });
  const es = assessProcessReadiness(makeLog({ cases: 3 }), { locale: 'es' });
  assert.match(ar.decision.rationale, /تحتاج|اجتاز/);
  assert.match(es.decision.rationale, /requieren revisión|superó/);
});

test('invalid sample thresholds and locale are rejected', () => {
  const log = makeLog();
  assert.throws(() => assessProcessReadiness(log, { minEvents: 0 }), /minEvents must be an integer/);
  assert.throws(() => assessProcessReadiness(log, { minCases: Number.MAX_SAFE_INTEGER }), /minCases must be an integer/);
  assert.throws(() => assessProcessReadiness(log, { minBoundaryCoverage: 1.01 }), /minBoundaryCoverage/);
  assert.throws(() => assessProcessReadiness(log, { locale: 'fr' }), /locale must be one of/);
});

test('wrong input and reference-model schemas are rejected', () => {
  assert.throws(() => assessProcessReadiness({ schema: 'wrong', events: [] }), /must use witness-process-event-log.v1/);
  assert.throws(() => assessProcessReadiness(makeLog(), { referenceModel: { schema: 'wrong' } }), /referenceModel must use/);
});
