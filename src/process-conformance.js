import { createHash } from 'node:crypto';
import { analyzeProcessEventLog, PROCESS_EVENT_LOG_SCHEMA, MAX_PROCESS_EVENTS } from './process-mining.js';

export const PROCESS_REFERENCE_MODEL_SCHEMA = 'witness-process-reference-model.v1';
export const PROCESS_CONFORMANCE_SCHEMA = 'witness-process-conformance.v1';
export const PROCESS_CONFORMANCE_ALLOWLIST_SCHEMA = 'witness-process-conformance-allowlist.v1';
export const MAX_CONFORMANCE_DEVIATIONS = 10_000;
export const MAX_CONFORMANCE_CASES = 100_000;

export class ProcessConformanceError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ProcessConformanceError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}
function fail(code, message, details) { throw new ProcessConformanceError(code, message, details); }
function isRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function validActivity(value) { return typeof value === 'string' && value.trim().length > 0 && value.length <= 256; }

function normalizeReferenceModel(model) {
  if (!isRecord(model) || model.schema !== PROCESS_REFERENCE_MODEL_SCHEMA) {
    fail('REFERENCE_MODEL_SCHEMA_INVALID', `Expected ${PROCESS_REFERENCE_MODEL_SCHEMA}.`);
  }
  if (!Array.isArray(model.activities) || model.activities.length === 0 || !model.activities.every(validActivity)) {
    fail('REFERENCE_MODEL_ACTIVITIES_INVALID', 'Reference model must contain a non-empty activities array of non-empty strings.');
  }
  const activities = new Set(model.activities);
  if (activities.size !== model.activities.length) fail('REFERENCE_MODEL_ACTIVITY_DUPLICATE', 'Reference model contains duplicate activities.');
  if (!Array.isArray(model.transitions) || model.transitions.length === 0) {
    fail('REFERENCE_MODEL_TRANSITIONS_INVALID', 'Reference model must contain at least one allowed transition.');
  }
  const transitions = new Set();
  const transitionList = [];
  for (let index = 0; index < model.transitions.length; index += 1) {
    const transition = model.transitions[index];
    if (!isRecord(transition) || !validActivity(transition.from) || !validActivity(transition.to)) {
      fail('REFERENCE_MODEL_TRANSITION_INVALID', `Transition at index ${index} must contain valid from and to activities.`);
    }
    if (!activities.has(transition.from) || !activities.has(transition.to)) {
      fail('REFERENCE_MODEL_TRANSITION_ACTIVITY_UNKNOWN', `Transition at index ${index} references an activity not declared in activities.`);
    }
    const key = JSON.stringify([transition.from, transition.to]);
    if (transitions.has(key)) fail('REFERENCE_MODEL_TRANSITION_DUPLICATE', `Duplicate transition ${transition.from} -> ${transition.to}.`);
    transitions.add(key);
    transitionList.push({ from: transition.from, to: transition.to });
  }
  for (const name of ['startActivities', 'endActivities']) {
    if (!Array.isArray(model[name]) || model[name].length === 0 || !model[name].every((value) => validActivity(value) && activities.has(value))) {
      fail('REFERENCE_MODEL_BOUNDARIES_INVALID', `${name} must be a non-empty list of declared activities.`);
    }
    if (new Set(model[name]).size !== model[name].length) fail('REFERENCE_MODEL_BOUNDARY_DUPLICATE', `${name} contains duplicates.`);
  }
  return {
    modelId: typeof model.modelId === 'string' && model.modelId.length <= 256 ? model.modelId : null,
    activities,
    transitionKeys: transitions,
    transitionList,
    startActivities: new Set(model.startActivities),
    endActivities: new Set(model.endActivities)
  };
}
function parseTimestamp(value) { return Date.parse(value); }
function compareEvents(a, b) {
  const timeDelta = parseTimestamp(a.timestamp) - parseTimestamp(b.timestamp);
  if (timeDelta) return timeDelta;
  if (Number.isSafeInteger(a.sequence) && Number.isSafeInteger(b.sequence) && a.sequence !== b.sequence) return a.sequence - b.sequence;
  if (typeof a.eventId === 'string' && typeof b.eventId === 'string' && a.eventId !== b.eventId) return a.eventId < b.eventId ? -1 : 1;
  if (a.activity !== b.activity) return a.activity < b.activity ? -1 : 1;
  return 0;
}

const ALLOWLIST_MATCH_FIELDS = Object.freeze({
  UNKNOWN_ACTIVITY: ['activity'],
  INVALID_START_ACTIVITY: ['activity'],
  INVALID_END_ACTIVITY: ['activity'],
  TRANSITION_NOT_ALLOWED: ['from', 'to']
});

function parseExplicitTimestamp(value) {
  if (typeof value !== 'string') return null;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|([+-])([01]\d|2[0-3]):([0-5]\d))$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day > days[month - 1]) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeAllowlist(input, nowMs) {
  if (input === null || input === undefined) return { rules: [], activeRules: [], ruleIds: [], activeRuleIds: [], expiredRuleIds: [], fingerprint: null };
  if (!isRecord(input) || input.schema !== PROCESS_CONFORMANCE_ALLOWLIST_SCHEMA || !Array.isArray(input.rules)) {
    fail('CONFORMANCE_ALLOWLIST_INVALID', `Expected ${PROCESS_CONFORMANCE_ALLOWLIST_SCHEMA} with a rules array.`);
  }
  if (input.rules.length > 500) fail('CONFORMANCE_ALLOWLIST_LIMIT_EXCEEDED', 'Allowlist may contain at most 500 rules.');
  const ids = new Set();
  const signatures = new Set();
  const rules = input.rules.map((rule, index) => {
    if (!isRecord(rule)) fail('CONFORMANCE_ALLOWLIST_RULE_INVALID', `Allowlist rule ${index} must be an object.`, { index });
    const allowedKeys = new Set(['ruleId', 'code', 'activity', 'from', 'to', 'reason', 'approvedBy', 'approvalReference', 'expiresAt']);
    if (Object.keys(rule).some((key) => !allowedKeys.has(key))) {
      fail('CONFORMANCE_ALLOWLIST_RULE_FIELD_INVALID', `Allowlist rule ${index} contains unsupported fields.`, { index });
    }
    if (typeof rule.ruleId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(rule.ruleId)) {
      fail('CONFORMANCE_ALLOWLIST_RULE_ID_INVALID', `Allowlist rule ${index} needs a stable ruleId (1–80 safe characters).`, { index });
    }
    if (ids.has(rule.ruleId)) fail('CONFORMANCE_ALLOWLIST_RULE_ID_DUPLICATE', `Duplicate allowlist ruleId ${rule.ruleId}.`);
    ids.add(rule.ruleId);
    const fields = ALLOWLIST_MATCH_FIELDS[rule.code];
    if (!fields) fail('CONFORMANCE_ALLOWLIST_CODE_UNSUPPORTED', `Allowlist rule ${rule.ruleId} uses an unsupported deviation code.`, { ruleId: rule.ruleId, code: rule.code ?? null });
    const presentMatchers = ['activity', 'from', 'to'].filter((key) => Object.hasOwn(rule, key));
    if (presentMatchers.length !== fields.length || fields.some((key) => !validActivity(rule[key])) || presentMatchers.some((key) => !fields.includes(key))) {
      fail('CONFORMANCE_ALLOWLIST_MATCHER_INVALID', `Allowlist rule ${rule.ruleId} must specify exactly: ${fields.join(', ')}.`, { ruleId: rule.ruleId, requiredFields: fields });
    }
    if (typeof rule.reason !== 'string' || !rule.reason.trim() || rule.reason.length > 500) {
      fail('CONFORMANCE_ALLOWLIST_REASON_INVALID', `Allowlist rule ${rule.ruleId} requires a reason of 1–500 characters.`, { ruleId: rule.ruleId });
    }
    if (typeof rule.approvedBy !== 'string' || !rule.approvedBy.trim() || rule.approvedBy.length > 120) {
      fail('CONFORMANCE_ALLOWLIST_APPROVER_INVALID', `Allowlist rule ${rule.ruleId} requires approvedBy (1–120 characters).`, { ruleId: rule.ruleId });
    }
    if (typeof rule.approvalReference !== 'string' || !rule.approvalReference.trim() || rule.approvalReference.length > 160) {
      fail('CONFORMANCE_ALLOWLIST_APPROVAL_REFERENCE_INVALID', `Allowlist rule ${rule.ruleId} requires approvalReference (1–160 characters).`, { ruleId: rule.ruleId });
    }
    const expiresAtMs = parseExplicitTimestamp(rule.expiresAt);
    if (expiresAtMs === null) {
      fail('CONFORMANCE_ALLOWLIST_EXPIRY_INVALID', `Allowlist rule ${rule.ruleId} requires expiresAt as a valid timezone-explicit ISO-8601 timestamp.`, { ruleId: rule.ruleId });
    }
    const signature = JSON.stringify([rule.code, ...fields.map((key) => rule[key])]);
    if (signatures.has(signature)) fail('CONFORMANCE_ALLOWLIST_RULE_DUPLICATE', `Duplicate allowlist match signature in rule ${rule.ruleId}.`, { ruleId: rule.ruleId });
    signatures.add(signature);
    return {
      ruleId: rule.ruleId,
      code: rule.code,
      ...Object.fromEntries(fields.map((key) => [key, rule[key]])),
      reason: rule.reason.trim(),
      approvedBy: rule.approvedBy.trim(),
      approvalReference: rule.approvalReference.trim(),
      expiresAt: rule.expiresAt,
      expiresAtMs,
      expired: expiresAtMs <= nowMs
    };
  });
  const activeRules = rules.filter((rule) => !rule.expired);
  const fingerprintRules = rules
    .map(({ expiresAtMs: ignoredMs, expired: ignoredExpired, ...rule }) => rule)
    .sort((a, b) => (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0));
  const fingerprint = createHash('sha256').update(JSON.stringify(fingerprintRules)).digest('hex');
  return {
    rules,
    activeRules,
    ruleIds: rules.map((rule) => rule.ruleId).sort(),
    activeRuleIds: activeRules.map((rule) => rule.ruleId).sort(),
    expiredRuleIds: rules.filter((rule) => rule.expired).map((rule) => rule.ruleId).sort(),
    fingerprint
  };
}

function matchAllowlistRule(deviation, rules) {
  const fields = ALLOWLIST_MATCH_FIELDS[deviation.code];
  if (!fields) return null;
  return rules.find((rule) => rule.code === deviation.code && fields.every((field) => rule[field] === deviation[field])) ?? null;
}

function summarizeCaseMetrics(cases) {
  const durations = cases.map((item) => item.cycleTimeMs).filter((value) => Number.isFinite(value) && value >= 0).sort((a, b) => a - b);
  const steps = cases.map((item) => item.eventCount).filter((value) => Number.isSafeInteger(value) && value >= 0).sort((a, b) => a - b);
  const mean = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  const nearestRank = (values, percentile) => values.length ? values[Math.max(0, Math.ceil(percentile * values.length) - 1)] : null;
  return {
    caseCount: cases.length,
    cycleTimeSampleCount: durations.length,
    averageCycleTimeMs: mean(durations),
    medianCycleTimeMs: nearestRank(durations, 0.5),
    p95CycleTimeMs: nearestRank(durations, 0.95),
    averageEventCount: mean(steps),
    medianEventCount: nearestRank(steps, 0.5)
  };
}

function metricDelta(conforming, deviating, key) {
  const left = conforming[key];
  const right = deviating[key];
  const difference = Number.isFinite(left) && Number.isFinite(right) ? right - left : null;
  const percentDifference = difference !== null && left !== 0 ? difference / left : null;
  return { conforming: left, deviating: right, difference, percentDifference };
}

/**
 * Check a case-centric event log against a deliberately transparent reference
 * model made of activities, allowed direct transitions, start activities, and
 * end activities. This is transition-level conformance, not Petri-net token
 * replay or optimal alignment; reports must not be described as either.
 */
export function checkProcessConformance(eventLog, referenceModel, { maxCases = MAX_CONFORMANCE_CASES, maxDeviations = MAX_CONFORMANCE_DEVIATIONS, allowlist = null, nowMs = Date.now() } = {}) {
  const model = normalizeReferenceModel(referenceModel);
  if (!Number.isSafeInteger(maxCases) || maxCases < 0 || maxCases > MAX_CONFORMANCE_CASES) fail('CONFORMANCE_CASE_LIMIT_INVALID', `maxCases must be between 0 and ${MAX_CONFORMANCE_CASES}.`);
  if (!Number.isSafeInteger(maxDeviations) || maxDeviations < 0 || maxDeviations > MAX_CONFORMANCE_DEVIATIONS) fail('CONFORMANCE_DEVIATION_LIMIT_INVALID', `maxDeviations must be between 0 and ${MAX_CONFORMANCE_DEVIATIONS}.`);
  if (!isRecord(eventLog) || eventLog.schema !== PROCESS_EVENT_LOG_SCHEMA || !Array.isArray(eventLog.events)) fail('CONFORMANCE_EVENT_LOG_INVALID', `Expected event log schema ${PROCESS_EVENT_LOG_SCHEMA}.`);
  if (eventLog.events.length > MAX_PROCESS_EVENTS) fail('CONFORMANCE_EVENT_LIMIT_EXCEEDED', `Event log has more than ${MAX_PROCESS_EVENTS} events.`);
  if (!Number.isFinite(nowMs) || !Number.isFinite(new Date(nowMs).getTime())) fail('CONFORMANCE_CLOCK_INVALID', 'nowMs must be a finite, date-representable epoch-millisecond value.');
  const allowlistPolicy = normalizeAllowlist(allowlist, nowMs);

  const analysis = analyzeProcessEventLog(eventLog);
  if (!analysis.comparable) {
    return {
      schema: PROCESS_CONFORMANCE_SCHEMA,
      status: 'NON_COMPARABLE', policyStatus: 'NON_COMPARABLE', comparable: false,
      modelId: model.modelId,
      method: 'direct-transition-and-boundary-check-v1',
      allowlist: { schema: PROCESS_CONFORMANCE_ALLOWLIST_SCHEMA, supplied: allowlist !== null && allowlist !== undefined, evaluatedAt: allowlist === null || allowlist === undefined ? null : new Date(nowMs).toISOString(), fingerprint: allowlistPolicy.fingerprint, ruleCount: allowlistPolicy.rules.length, activeRuleIds: allowlistPolicy.activeRuleIds, expiredRuleIds: allowlistPolicy.expiredRuleIds },
      reasons: ['event_log_incomplete_or_ordering_ambiguous'],
      eventLogQuality: analysis.dataQuality,
      summary: null,
      performanceImpact: null,
      cases: [],
      deviations: [],
      limitations: ['This checker validates activity membership, start/end boundaries, and adjacent transitions only.', 'It does not perform Petri-net token replay, optimal alignment, data-aware guards, or causal inference.']
    };
  }

  const caseMap = new Map();
  for (let index = 0; index < eventLog.events.length; index += 1) {
    const event = eventLog.events[index];
    if (!caseMap.has(event.caseId)) caseMap.set(event.caseId, []);
    caseMap.get(event.caseId).push({ ...event, inputIndex: index });
  }
  if (caseMap.size > maxCases) fail('CONFORMANCE_CASE_LIMIT_EXCEEDED', `Event log contains ${caseMap.size} cases; limit is ${maxCases}.`, { actual: caseMap.size, limit: maxCases });

  const caseReports = [];
  const deviations = [];
  const deviationCounts = new Map();
  let conformingCaseCount = 0;
  let policyConformingCaseCount = 0;
  let deviationTotal = 0;
  let allowlistedDeviationTotal = 0;
  let unallowlistedDeviationTotal = 0;
  const addDeviation = (caseId, code, details) => {
    deviationTotal += 1;
    deviationCounts.set(code, (deviationCounts.get(code) ?? 0) + 1);
    const raw = { caseId, code, ...details };
    const rule = matchAllowlistRule(raw, allowlistPolicy.activeRules);
    if (rule) allowlistedDeviationTotal += 1; else unallowlistedDeviationTotal += 1;
    if (deviations.length < maxDeviations) {
      deviations.push({ ...raw, allowlisted: Boolean(rule), allowlistRuleId: rule?.ruleId ?? null, allowlistReason: rule?.reason ?? null, allowlistApprovedBy: rule?.approvedBy ?? null, allowlistApprovalReference: rule?.approvalReference ?? null, allowlistExpiresAt: rule?.expiresAt ?? null });
    }
    return { allowlisted: Boolean(rule) };
  };

  for (const [caseId, caseEvents] of [...caseMap.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    caseEvents.sort(compareEvents);
    const activities = caseEvents.map((event) => event.activity);
    const beforeCount = deviationTotal;
    const beforeAllowlistedCount = allowlistedDeviationTotal;
    const beforeUnallowlistedCount = unallowlistedDeviationTotal;
    if (!activities.length) addDeviation(caseId, 'EMPTY_TRACE', {});
    for (let index = 0; index < activities.length; index += 1) {
      const activity = activities[index];
      if (!model.activities.has(activity)) addDeviation(caseId, 'UNKNOWN_ACTIVITY', { eventIndex: index, activity });
    }
    if (activities.length && !model.startActivities.has(activities[0])) {
      addDeviation(caseId, 'INVALID_START_ACTIVITY', { activity: activities[0], allowed: [...model.startActivities].sort() });
    }
    for (let index = 1; index < activities.length; index += 1) {
      const from = activities[index - 1];
      const to = activities[index];
      if (model.activities.has(from) && model.activities.has(to) && !model.transitionKeys.has(JSON.stringify([from, to]))) {
        addDeviation(caseId, 'TRANSITION_NOT_ALLOWED', { from, to, transitionIndex: index - 1 });
      }
    }
    if (activities.length && !model.endActivities.has(activities.at(-1))) {
      addDeviation(caseId, 'INVALID_END_ACTIVITY', { activity: activities.at(-1), allowed: [...model.endActivities].sort() });
    }
    const count = deviationTotal - beforeCount;
    const caseAllowlistedCount = allowlistedDeviationTotal - beforeAllowlistedCount;
    const caseUnallowlistedCount = unallowlistedDeviationTotal - beforeUnallowlistedCount;
    if (count === 0) conformingCaseCount += 1;
    if (caseUnallowlistedCount === 0) policyConformingCaseCount += 1;
    const cycleTimeMs = caseEvents.length
      ? parseTimestamp(caseEvents.at(-1).timestamp) - parseTimestamp(caseEvents[0].timestamp)
      : null;
    caseReports.push({
      caseId,
      eventCount: activities.length,
      activities,
      cycleTimeMs,
      conformance: count === 0 ? 'CONFORMANT' : 'DEVIATING',
      policyConformance: caseUnallowlistedCount === 0 ? 'POLICY_CONFORMANT' : 'POLICY_DEVIATING',
      deviationCount: count,
      allowlistedDeviationCount: caseAllowlistedCount,
      unallowlistedDeviationCount: caseUnallowlistedCount
    });
  }

  const caseCount = caseReports.length;
  const rawConformingCases = caseReports.filter((item) => item.conformance === 'CONFORMANT');
  const rawDeviatingCases = caseReports.filter((item) => item.conformance === 'DEVIATING');
  const conformingMetrics = summarizeCaseMetrics(rawConformingCases);
  const deviatingMetrics = summarizeCaseMetrics(rawDeviatingCases);
  const performanceImpact = {
    method: 'descriptive-cohort-comparison-v1',
    conforming: conformingMetrics,
    deviating: deviatingMetrics,
    delta: {
      averageCycleTimeMs: metricDelta(conformingMetrics, deviatingMetrics, 'averageCycleTimeMs'),
      medianCycleTimeMs: metricDelta(conformingMetrics, deviatingMetrics, 'medianCycleTimeMs'),
      p95CycleTimeMs: metricDelta(conformingMetrics, deviatingMetrics, 'p95CycleTimeMs'),
      averageEventCount: metricDelta(conformingMetrics, deviatingMetrics, 'averageEventCount'),
      medianEventCount: metricDelta(conformingMetrics, deviatingMetrics, 'medianEventCount')
    },
    limitations: ['Differences describe observed groups and do not establish that deviations caused the KPI difference.', 'Cycle time is max event timestamp minus min event timestamp per case; it is not resource working time.']
  };
  const policyStatus = unallowlistedDeviationTotal === 0 ? 'POLICY_CONFORMANT' : 'POLICY_DEVIATIONS_FOUND';
  return {
    schema: PROCESS_CONFORMANCE_SCHEMA,
    status: deviationTotal === 0 ? 'CONFORMANT' : 'DEVIATIONS_FOUND',
    policyStatus,
    comparable: true,
    modelId: model.modelId,
    method: 'direct-transition-and-boundary-check-v1',
    allowlist: { schema: PROCESS_CONFORMANCE_ALLOWLIST_SCHEMA, supplied: allowlist !== null && allowlist !== undefined, evaluatedAt: allowlist === null || allowlist === undefined ? null : new Date(nowMs).toISOString(), fingerprint: allowlistPolicy.fingerprint, ruleCount: allowlistPolicy.rules.length, activeRuleIds: allowlistPolicy.activeRuleIds, expiredRuleIds: allowlistPolicy.expiredRuleIds },
    eventLogRunId: eventLog.runId ?? null,
    referenceModel: {
      schema: PROCESS_REFERENCE_MODEL_SCHEMA,
      activityCount: model.activities.size,
      transitionCount: model.transitionList.length,
      startActivities: [...model.startActivities].sort(),
      endActivities: [...model.endActivities].sort()
    },
    summary: {
      caseCount,
      conformingCaseCount,
      deviatingCaseCount: caseCount - conformingCaseCount,
      conformanceRate: caseCount ? conformingCaseCount / caseCount : null,
      deviationCount: deviationTotal,
      allowlistedDeviationCount: allowlistedDeviationTotal,
      unallowlistedDeviationCount: unallowlistedDeviationTotal,
      policyConformingCaseCount,
      policyDeviatingCaseCount: caseCount - policyConformingCaseCount,
      policyConformanceRate: caseCount ? policyConformingCaseCount / caseCount : null,
      allowlistRuleCount: allowlistPolicy.rules.length,
      activeAllowlistRuleCount: allowlistPolicy.activeRules.length,
      expiredAllowlistRuleCount: allowlistPolicy.expiredRuleIds.length,
      deviationCounts: [...deviationCounts].sort(([a], [b]) => a.localeCompare(b)).map(([code, count]) => ({ code, count })),
      detailedDeviationCount: deviations.length,
      deviationsTruncated: deviationTotal > deviations.length
    },
    performanceImpact,
    cases: caseReports,
    deviations,
    limitations: ['This checker validates activity membership, start/end boundaries, and adjacent transitions only.', 'It does not perform Petri-net token replay, optimal alignment, data-aware guards, or causal inference.', 'A conforming trace means conforming to this supplied transition model, not necessarily to a business policy that was not encoded in the model.']
  };
}
