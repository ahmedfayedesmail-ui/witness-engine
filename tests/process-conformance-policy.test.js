import test from 'node:test';
import assert from 'node:assert/strict';
import { checkProcessConformance, PROCESS_REFERENCE_MODEL_SCHEMA, PROCESS_CONFORMANCE_ALLOWLIST_SCHEMA } from '../src/process-conformance.js';
import { PROCESS_EVENT_LOG_SCHEMA } from '../src/process-mining.js';

function log(traces, { runId = 'conformance-policy-run' } = {}) {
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
    activities: ['Create', 'Approve', 'Ship', 'Cancel', 'ManualReview'],
    transitions: [{ from: 'Create', to: 'Approve' }, { from: 'Approve', to: 'Ship' }, { from: 'Create', to: 'Cancel' }],
    startActivities: ['Create'],
    endActivities: ['Ship', 'Cancel'],
    ...overrides
  };
}
function allowlist(rules) { return { schema: PROCESS_CONFORMANCE_ALLOWLIST_SCHEMA, rules: rules.map((rule) => ({ approvedBy: 'process-owner', approvalReference: 'TEST-EXCEPTION-1', expiresAt: '2099-01-01T00:00:00Z', ...rule })) }; }

 test('precise allowlist preserves raw deviation but reports policy-adjusted conformance', () => {
  const report = checkProcessConformance(log({ accepted: ['Create', 'Approve', 'Cancel'], clean: ['Create', 'Approve', 'Ship'] }), model(), {
    allowlist: allowlist([{ ruleId: 'known-cancel-route', code: 'TRANSITION_NOT_ALLOWED', from: 'Approve', to: 'Cancel', reason: 'Approved exception WF-42.' }])
  });
  assert.equal(report.status, 'DEVIATIONS_FOUND');
  assert.equal(report.policyStatus, 'POLICY_CONFORMANT');
  assert.equal(report.summary.conformanceRate, 0.5);
  assert.equal(report.summary.policyConformanceRate, 1);
  assert.equal(report.summary.deviationCount, 1);
  assert.equal(report.summary.allowlistedDeviationCount, 1);
  assert.equal(report.summary.unallowlistedDeviationCount, 0);
  assert.equal(report.deviations[0].allowlisted, true);
  assert.equal(report.deviations[0].allowlistRuleId, 'known-cancel-route');
  assert.match(report.deviations[0].allowlistReason, /WF-42/);
});

test('an unrelated violation still blocks policy conformance even if one exception is allowlisted', () => {
  const report = checkProcessConformance(log({ c: ['Create', 'ManualReview', 'Approve', 'Cancel'] }), model(), {
    allowlist: allowlist([{ ruleId: 'manual-review', code: 'TRANSITION_NOT_ALLOWED', from: 'Create', to: 'ManualReview', reason: 'Approved exception.' }])
  });
  assert.equal(report.status, 'DEVIATIONS_FOUND');
  assert.equal(report.policyStatus, 'POLICY_DEVIATIONS_FOUND');
  assert.equal(report.summary.allowlistedDeviationCount, 1);
  assert.ok(report.summary.unallowlistedDeviationCount > 0);
});

test('allowlist rejects broad matchers instead of silently accepting all deviations of a type', () => {
  assert.throws(() => checkProcessConformance(log({ c: ['Create', 'Approve', 'Ship'] }), model(), {
    allowlist: allowlist([{ ruleId: 'too-broad', code: 'TRANSITION_NOT_ALLOWED', reason: 'Broad exception.' }])
  }), { code: 'CONFORMANCE_ALLOWLIST_MATCHER_INVALID' });
});

test('allowlist rejects duplicate rule identifiers and duplicate match signatures', () => {
  const duplicateId = allowlist([
    { ruleId: 'same', code: 'INVALID_END_ACTIVITY', activity: 'Approve', reason: 'First.' },
    { ruleId: 'same', code: 'INVALID_START_ACTIVITY', activity: 'Approve', reason: 'Second.' }
  ]);
  assert.throws(() => checkProcessConformance(log({ c: ['Approve'] }), model(), { allowlist: duplicateId }), { code: 'CONFORMANCE_ALLOWLIST_RULE_ID_DUPLICATE' });
  const duplicateMatcher = allowlist([
    { ruleId: 'a', code: 'TRANSITION_NOT_ALLOWED', from: 'Create', to: 'ManualReview', reason: 'First.' },
    { ruleId: 'b', code: 'TRANSITION_NOT_ALLOWED', from: 'Create', to: 'ManualReview', reason: 'Second.' }
  ]);
  assert.throws(() => checkProcessConformance(log({ c: ['Create'] }), model(), { allowlist: duplicateMatcher }), { code: 'CONFORMANCE_ALLOWLIST_RULE_DUPLICATE' });
});

test('allowlist rejects unknown codes, unsupported keys, missing reasons, and excessive rules', () => {
  assert.throws(() => checkProcessConformance(log({ c: ['Create'] }), model(), { allowlist: allowlist([{ ruleId: 'bad', code: 'ANYTHING', reason: 'No.' }]) }), { code: 'CONFORMANCE_ALLOWLIST_CODE_UNSUPPORTED' });
  assert.throws(() => checkProcessConformance(log({ c: ['Create'] }), model(), { allowlist: allowlist([{ ruleId: 'bad', code: 'INVALID_END_ACTIVITY', activity: 'Approve', reason: 'No.', regex: '.*' }]) }), { code: 'CONFORMANCE_ALLOWLIST_RULE_FIELD_INVALID' });
  assert.throws(() => checkProcessConformance(log({ c: ['Create'] }), model(), { allowlist: allowlist([{ ruleId: 'bad', code: 'INVALID_END_ACTIVITY', activity: 'Approve', reason: ' ' }]) }), { code: 'CONFORMANCE_ALLOWLIST_REASON_INVALID' });
  assert.throws(() => checkProcessConformance(log({ c: ['Create'] }), model(), { allowlist: allowlist(Array.from({ length: 501 }, (_, i) => ({ ruleId: `r${i}`, code: 'INVALID_END_ACTIVITY', activity: `a${i}`, reason: 'Bounded.' }))) }), { code: 'CONFORMANCE_ALLOWLIST_LIMIT_EXCEEDED' });
});

test('conformance report compares cycle-time and step KPIs descriptively by raw cohort', () => {
  const report = checkProcessConformance(log({ clean: ['Create', 'Approve', 'Ship'], deviating: ['Create', 'ManualReview', 'Approve', 'Ship'] }), model());
  assert.equal(report.cases.find((item) => item.caseId === 'clean').cycleTimeMs, 120_000);
  assert.equal(report.cases.find((item) => item.caseId === 'deviating').cycleTimeMs, 180_000);
  assert.equal(report.performanceImpact.conforming.caseCount, 1);
  assert.equal(report.performanceImpact.deviating.caseCount, 1);
  assert.equal(report.performanceImpact.delta.averageCycleTimeMs.difference, 60_000);
  assert.equal(report.performanceImpact.delta.averageEventCount.difference, 1);
  assert.ok(report.performanceImpact.limitations.some((item) => item.includes('do not establish')));
});

test('empty cohort KPI values are null rather than fabricated zeros', () => {
  const report = checkProcessConformance(log({ c: ['Create', 'Approve', 'Ship'] }), model());
  assert.equal(report.performanceImpact.deviating.caseCount, 0);
  assert.equal(report.performanceImpact.deviating.averageCycleTimeMs, null);
  assert.equal(report.performanceImpact.delta.averageCycleTimeMs.difference, null);
});

test('non-comparable log cannot earn policy conformance through an allowlist', () => {
  const input = { schema: PROCESS_EVENT_LOG_SCHEMA, events: [
    { caseId: 'c', activity: 'Create', timestamp: '2026-01-01T10:00:00Z' },
    { caseId: 'c', activity: 'Approve', timestamp: '2026-01-01T10:00:00Z' }
  ] };
  const report = checkProcessConformance(input, model(), { allowlist: allowlist([{ ruleId: 'anything', code: 'TRANSITION_NOT_ALLOWED', from: 'Create', to: 'Approve', reason: 'Test.' }]) });
  assert.equal(report.comparable, false);
  assert.equal(report.policyStatus, 'NON_COMPARABLE');
  assert.equal(report.summary, null);
  assert.equal(report.performanceImpact, null);
});


test('expired exceptions are reported but never suppress a raw deviation', () => {
  const exceptionList = allowlist([{ ruleId: 'expired-cancel-route', code: 'TRANSITION_NOT_ALLOWED', from: 'Approve', to: 'Cancel', reason: 'Expired exception.' }]);
  exceptionList.rules[0].expiresAt = '2026-10-01T00:00:00Z';
  const report = checkProcessConformance(log({ c: ['Create', 'Approve', 'Cancel'] }), model(), { allowlist: exceptionList, nowMs: Date.parse('2026-10-22T09:00:00Z') });
  assert.equal(report.allowlist.ruleCount, 1);
  assert.deepEqual(report.allowlist.activeRuleIds, []);
  assert.deepEqual(report.allowlist.expiredRuleIds, ['expired-cancel-route']);
  assert.equal(report.summary.expiredAllowlistRuleCount, 1);
  assert.equal(report.summary.allowlistedDeviationCount, 0);
  assert.equal(report.summary.unallowlistedDeviationCount, 1);
  assert.equal(report.policyStatus, 'POLICY_DEVIATIONS_FOUND');
});

test('approver, approval reference, and expiry are mandatory governance metadata', () => {
  const base = { ruleId: 'governed-rule', code: 'TRANSITION_NOT_ALLOWED', from: 'Approve', to: 'Cancel', reason: 'Documented exception.' };
  assert.throws(() => checkProcessConformance(log({ c: ['Create'] }), model(), { allowlist: { schema: PROCESS_CONFORMANCE_ALLOWLIST_SCHEMA, rules: [{ ...base, approvalReference: 'EX-1', expiresAt: '2099-01-01T00:00:00Z' }] } }), { code: 'CONFORMANCE_ALLOWLIST_APPROVER_INVALID' });
  assert.throws(() => checkProcessConformance(log({ c: ['Create'] }), model(), { allowlist: { schema: PROCESS_CONFORMANCE_ALLOWLIST_SCHEMA, rules: [{ ...base, approvedBy: 'owner', expiresAt: '2099-01-01T00:00:00Z' }] } }), { code: 'CONFORMANCE_ALLOWLIST_APPROVAL_REFERENCE_INVALID' });
  assert.throws(() => checkProcessConformance(log({ c: ['Create'] }), model(), { allowlist: allowlist([{ ...base, expiresAt: '2099-02-30T00:00:00Z' }]) }), { code: 'CONFORMANCE_ALLOWLIST_EXPIRY_INVALID' });
  assert.throws(() => checkProcessConformance(log({ c: ['Create'] }), model(), { nowMs: Number.NaN }), { code: 'CONFORMANCE_CLOCK_INVALID' });
});


test('allowlist fingerprint is order-independent, changes with approval metadata, and records evaluation time', () => {
  const base = allowlist([
    { ruleId: 'a', code: 'INVALID_END_ACTIVITY', activity: 'Approve', reason: 'First exception.' },
    { ruleId: 'b', code: 'TRANSITION_NOT_ALLOWED', from: 'Approve', to: 'Cancel', reason: 'Second exception.' }
  ]);
  const reverse = allowlist([...base.rules].reverse());
  const changed = allowlist(base.rules.map((rule) => rule.ruleId === 'a' ? { ...rule, approvalReference: 'CHANGED-REF' } : rule));
  const timestamp = Date.parse('2026-10-22T09:00:00Z');
  const reportA = checkProcessConformance(log({ c: ['Create', 'Approve', 'Ship'] }), model(), { allowlist: base, nowMs: timestamp });
  const reportB = checkProcessConformance(log({ c: ['Create', 'Approve', 'Ship'] }), model(), { allowlist: reverse, nowMs: timestamp });
  const reportChanged = checkProcessConformance(log({ c: ['Create', 'Approve', 'Ship'] }), model(), { allowlist: changed, nowMs: timestamp });
  assert.equal(reportA.allowlist.fingerprint, reportB.allowlist.fingerprint);
  assert.notEqual(reportA.allowlist.fingerprint, reportChanged.allowlist.fingerprint);
  assert.equal(reportA.allowlist.evaluatedAt, '2026-10-22T09:00:00.000Z');
  const withoutPolicy = checkProcessConformance(log({ c: ['Create', 'Approve', 'Ship'] }), model());
  assert.equal(withoutPolicy.allowlist.fingerprint, null);
  assert.equal(withoutPolicy.allowlist.evaluatedAt, null);
});
