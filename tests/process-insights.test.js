import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeProcessEventLog, PROCESS_EVENT_LOG_SCHEMA } from '../src/process-mining.js';
import { checkProcessConformance, PROCESS_REFERENCE_MODEL_SCHEMA } from '../src/process-conformance.js';
import { compareProcessVariantDrift } from '../src/process-variant-drift.js';
import { buildProcessInsights, PROCESS_INSIGHTS_SCHEMA } from '../src/process-insights.js';

function makeLog({ cases = 20, reworkEvery = 4, longEvery = 10, runId = 'insight-fixture' } = {}) {
  const events = [];
  const base = Date.parse('2026-01-01T00:00:00Z');
  for (let index = 0; index < cases; index += 1) {
    const caseId = `case-${String(index + 1).padStart(3, '0')}`;
    const rework = reworkEvery > 0 && index % reworkEvery === 0;
    const long = longEvery > 0 && index % longEvery === 0;
    const activities = ['Order created', 'Payment captured'];
    if (rework) activities.push('Payment captured');
    activities.push('Order fulfilled');
    const durationMinutes = long ? 480 : 60;
    for (let step = 0; step < activities.length; step += 1) {
      let minute;
      if (step === 0) minute = 0;
      else if (step === activities.length - 1) minute = durationMinutes;
      else minute = Math.floor((durationMinutes * step) / (activities.length - 1));
      events.push({
        caseId,
        activity: activities[step],
        timestamp: new Date(base + index * 86_400_000 + minute * 60_000).toISOString(),
        eventId: `${caseId}-event-${step + 1}`,
        sequence: step
      });
    }
  }
  return { schema: PROCESS_EVENT_LOG_SCHEMA, runId, events };
}

function model() {
  return {
    schema: PROCESS_REFERENCE_MODEL_SCHEMA,
    modelId: 'orders-v1',
    activities: ['Order created', 'Payment captured', 'Order fulfilled'],
    transitions: [
      { from: 'Order created', to: 'Payment captured' },
      { from: 'Payment captured', to: 'Order fulfilled' }
    ],
    startActivities: ['Order created'],
    endActivities: ['Order fulfilled']
  };
}

function fixture({ ...options } = {}) {
  const log = makeLog(options);
  const analysis = analyzeProcessEventLog(log);
  const conformance = checkProcessConformance(log, model());
  return { log, analysis, conformance };
}

test('insights generate clear operational cards from a comparable analysis and link claims to source metrics', () => {
  const { analysis, conformance } = fixture();
  const report = buildProcessInsights({ analysis, conformance, locale: 'en' });
  assert.equal(report.schema, PROCESS_INSIGHTS_SCHEMA);
  assert.equal(report.status, 'COMPARABLE');
  assert.equal(report.comparable, true);
  assert.ok(report.insightCount >= 3);
  assert.ok(report.insights.some((item) => item.type === 'REPEATED_ACTIVITY_PATTERN'));
  assert.ok(report.insights.some((item) => item.type === 'LONG_TAIL_CYCLE_TIME'));
  assert.ok(report.insights.some((item) => item.type === 'PROCESS_CONFORMANCE_DEVIATIONS'));
  for (const item of report.insights) {
    assert.match(item.id, /^pi-[a-f0-9]{16}$/);
    assert.ok(Array.isArray(item.evidence) && item.evidence.length > 0);
    for (const reference of item.evidence) {
      assert.equal(typeof reference.source, 'string');
      assert.equal(typeof reference.path, 'string');
      assert.ok(Object.hasOwn(reference, 'value'));
    }
  }
  assert.equal(JSON.stringify(report).includes('case-001'), false, 'insight report must not copy case-level identifiers');
});

test('insight output is deterministic for identical input and fingerprints change when source changes', () => {
  const first = fixture();
  const reportA = buildProcessInsights({ analysis: first.analysis, conformance: first.conformance, locale: 'en' });
  const reportB = buildProcessInsights({ analysis: first.analysis, conformance: first.conformance, locale: 'en' });
  assert.deepEqual(reportA, reportB);
  const other = fixture({ runId: 'different-run' });
  const reportC = buildProcessInsights({ analysis: other.analysis, conformance: other.conformance, locale: 'en' });
  assert.notEqual(reportA.sourceFingerprints.analysis, reportC.sourceFingerprints.analysis);
});

test('Arabic locale returns localized titles and text without changing evidence metrics', () => {
  const { analysis } = fixture();
  const report = buildProcessInsights({ analysis, locale: 'ar' });
  assert.equal(report.locale, 'ar');
  assert.match(report.executiveSummary, /الحالات \d+/);
  assert.ok(report.insights.some((item) => /تكرار الأنشطة/.test(item.title)));
  assert.equal(report.insights.find((item) => item.type === 'REPEATED_ACTIVITY_PATTERN').evidence[0].value, 5);
});

test('Spanish locale is supported explicitly', () => {
  const { analysis } = fixture();
  const report = buildProcessInsights({ analysis, locale: 'es' });
  assert.match(report.executiveSummary, /caso\(s\)/);
  assert.ok(report.insights.some((item) => item.title === 'Se repiten actividades con frecuencia'));
});

test('incomplete analysis suppresses operational conclusions', () => {
  const { analysis } = fixture();
  const incomplete = { ...analysis, status: 'incomplete', comparable: false, dataQuality: { ...analysis.dataQuality, complete: false, status: 'incomplete', issueCount: 2, issueCodes: ['TIMESTAMP_MISSING_OR_INVALID', 'AMBIGUOUS_EVENT_ORDER'] } };
  const report = buildProcessInsights({ analysis: incomplete, locale: 'en' });
  assert.equal(report.status, 'NON_COMPARABLE');
  assert.equal(report.comparable, false);
  assert.equal(report.decision.operationalRecommendationsAllowed, false);
  assert.deepEqual(report.insights.map((item) => item.type), ['DATA_QUALITY_BLOCKER']);
  assert.match(report.insights[0].explanation, /operational performance and path recommendations have been withheld/i);
});

test('small sample disables recurring operational-pattern conclusions', () => {
  const log = makeLog({ cases: 4, reworkEvery: 2, longEvery: 2 });
  const analysis = analyzeProcessEventLog(log);
  const report = buildProcessInsights({ analysis, minimumCases: 10 });
  assert.equal(report.decision.sampleIsBelowMinimum, true);
  assert.ok(report.insights.some((item) => item.type === 'SMALL_SAMPLE'));
  assert.equal(report.insights.some((item) => item.type === 'REPEATED_ACTIVITY_PATTERN'), false);
  assert.equal(report.insights.some((item) => item.type === 'LONG_TAIL_CYCLE_TIME'), false);
});

test('dominant variant insight is descriptive and does not label a common path defective', () => {
  const log = makeLog({ cases: 20, reworkEvery: 10, longEvery: 0 });
  const analysis = analyzeProcessEventLog(log);
  const report = buildProcessInsights({ analysis });
  assert.ok(report.insights.some((item) => item.type === 'DOMINANT_PROCESS_VARIANT'));
  const item = report.insights.find((candidate) => candidate.type === 'DOMINANT_PROCESS_VARIANT');
  assert.match(item.explanation, /Frequency alone does not determine whether the path is good or bad/);
});

test('non-comparable conformance and drift reports produce warnings rather than conclusions', () => {
  const { analysis } = fixture();
  const conformance = { schema: 'witness-process-conformance.v1', comparable: false, status: 'NON_COMPARABLE', summary: null, reasons: ['event_log_incomplete_or_ordering_ambiguous'] };
  const drift = { schema: 'witness-process-variant-drift.v1', comparable: false, status: 'NON_COMPARABLE', summary: { entryCount: 0 }, reasons: ['current:analysis_incomplete'] };
  const report = buildProcessInsights({ analysis, conformance, drift });
  assert.equal(report.status, 'PARTIALLY_NON_COMPARABLE');
  assert.ok(report.insights.some((item) => item.type === 'CONFORMANCE_NON_COMPARABLE'));
  assert.ok(report.insights.some((item) => item.type === 'DRIFT_NON_COMPARABLE'));
  assert.equal(report.insights.some((item) => item.type === 'PROCESS_CONFORMANCE_DEVIATIONS'), false);
  assert.equal(report.insights.some((item) => item.type === 'PROCESS_VARIANT_DRIFT'), false);
});

test('comparable drift produces an actionable summary with source run references', () => {
  const previous = analyzeProcessEventLog(makeLog({ runId: 'before', reworkEvery: 4, longEvery: 10 }));
  const current = analyzeProcessEventLog(makeLog({ runId: 'after', reworkEvery: 0, longEvery: 0 }));
  const drift = compareProcessVariantDrift(previous, current);
  const report = buildProcessInsights({ analysis: current, drift });
  const item = report.insights.find((candidate) => candidate.type === 'PROCESS_VARIANT_DRIFT');
  assert.ok(item);
  assert.match(item.explanation, /new path variant/);
  assert.ok(item.evidence.some((entry) => entry.path === '$.previousRunId' && entry.value === 'before'));
  assert.equal(report.comparable, true);
});

test('descriptive conforming-versus-deviating performance comparison includes causal caveat', () => {
  const base = fixture();
  const report = buildProcessInsights({ analysis: base.analysis, conformance: base.conformance });
  const item = report.insights.find((candidate) => candidate.type === 'CONFORMANCE_COHORT_PERFORMANCE_DIFFERENCE');
  // The sample is intentionally too small in the deviating cohort, so no cohort comparison is generated.
  assert.equal(item, undefined);
  const secondFixture = fixture({ cases: 22, reworkEvery: 2, longEvery: 0 });
  const synthetic = {
    ...secondFixture.conformance,
    performanceImpact: {
      conforming: { caseCount: 11, medianCycleTimeMs: 3_600_000 },
      deviating: { caseCount: 11, medianCycleTimeMs: 7_200_000 }
    }
  };
  const analysis2 = secondFixture.analysis;
  const report2 = buildProcessInsights({ analysis: analysis2, conformance: synthetic });
  const item2 = report2.insights.find((candidate) => candidate.type === 'CONFORMANCE_COHORT_PERFORMANCE_DIFFERENCE');
  assert.ok(item2);
  assert.match(item2.explanation, /not evidence that deviation caused the difference/i);
  assert.ok(item2.caveats.some((caveat) => /does not establish causation/i.test(caveat)));
});

test('invalid schemas, locales, comparability flags and thresholds are rejected', () => {
  const { analysis } = fixture();
  assert.throws(() => buildProcessInsights({ analysis: { ...analysis, schema: 'other' } }), /must use schema/);
  assert.throws(() => buildProcessInsights({ analysis: { ...analysis, comparable: 'yes' } }), /explicitly boolean/);
  assert.throws(() => buildProcessInsights({ analysis, locale: 'fr' }), /locale must be one of/);
  assert.throws(() => buildProcessInsights({ analysis, minimumCases: 0 }), /minimumCases must be an integer/);
  assert.throws(() => buildProcessInsights({ analysis, conformance: { schema: 'wrong', comparable: true } }), /must use schema/);
  assert.throws(() => buildProcessInsights({ analysis: { ...analysis, status: 'incomplete' } }), /comparability contradicts its status/);
  assert.throws(() => buildProcessInsights({ analysis: { ...analysis, variants: analysis.variants.map((item, index) => index === 0 ? { ...item, frequency: item.frequency + 999 } : item) } }), /frequencies do not match summary.totalCases/);
  assert.throws(() => buildProcessInsights({ analysis, conformance: { schema: 'witness-process-conformance.v1', comparable: true, status: 'CONFORMANT', summary: { caseCount: 2, conformingCaseCount: 2, deviatingCaseCount: 1, deviationCount: 0, allowlistedDeviationCount: 0, unallowlistedDeviationCount: 0, conformanceRate: 1, policyConformanceRate: 1 } } }), /internally inconsistent/);
  assert.throws(() => buildProcessInsights({ analysis, drift: { schema: 'witness-process-variant-drift.v1', comparable: true, status: 'COMPARABLE', summary: { entryCount: 3, newVariants: 0, absentVariants: 0, frequencyChanged: 0, shareShifted: 0 }, entries: [] } }), /inconsistent summary entries/);
});

test('no-threshold report does not claim that the process is healthy', () => {
  const analysis = analyzeProcessEventLog(makeLog({ cases: 3, reworkEvery: 0, longEvery: 0 }));
  const report = buildProcessInsights({ analysis, minimumCases: 10 });
  assert.ok(report.insights.some((item) => item.type === 'SMALL_SAMPLE'));
  assert.equal(report.insights.some((item) => item.type === 'NO_THRESHOLD_TRIGGERED'), false);
  assert.match(report.limitations.join(' '), /does not by itself establish a root cause/i);
});
