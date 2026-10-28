import { createHash } from 'node:crypto';

export const PROCESS_EVENT_LOG_SCHEMA = 'witness-process-event-log.v1';
export const PROCESS_ANALYSIS_SCHEMA = 'witness-process-analysis.v1';
export const MAX_PROCESS_EVENTS = 250_000;
export const MAX_PROCESS_CASES = 100_000;
export const MAX_PROCESS_VARIANTS = 5_000;
export const MAX_QUALITY_ISSUES = 100;

export class ProcessMiningError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ProcessMiningError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function fail(code, message, details) {
  throw new ProcessMiningError(code, message, details);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function hash(value, length = 24) {
  return createHash('sha256').update(value).digest('hex').slice(0, length);
}

function validId(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 256;
}

function parseTimestamp(value) {
  // Require an explicit timezone. Parsing a timezone-naive timestamp with the
  // host's local timezone would make analysis environment-dependent.
  if (typeof value !== 'string') return null;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|([+-])([01]\d|2[0-3]):([0-5]\d))$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (day > daysInMonth) return null;
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? millis : null;
}

function addIssue(state, code, index, message) {
  state.issueCount += 1;
  state.issueCodes.add(code);
  if (state.issues.length < MAX_QUALITY_ISSUES) {
    state.issues.push({ code, eventIndex: index, message });
  }
}

function summarizeDurations(values) {
  if (values.length === 0) {
    return { sampleCount: 0, minMs: null, maxMs: null, meanMs: null, p50Ms: null, p90Ms: null, p95Ms: null, p99Ms: null };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  const at = (p) => sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
  return {
    sampleCount: sorted.length,
    minMs: sorted[0],
    maxMs: sorted[sorted.length - 1],
    meanMs: total / sorted.length,
    p50Ms: at(50),
    p90Ms: at(90),
    p95Ms: at(95),
    p99Ms: at(99)
  };
}

function normalizeEvent(event, index, seenEventIds, quality) {
  if (!isRecord(event)) {
    addIssue(quality, 'EVENT_NOT_OBJECT', index, 'Event must be an object.');
    return null;
  }
  const caseId = event.caseId;
  const activity = event.activity;
  const eventTimeMs = parseTimestamp(event.timestamp);
  let invalid = false;
  if (!validId(caseId)) {
    addIssue(quality, 'CASE_ID_MISSING_OR_INVALID', index, 'caseId must be a non-empty string of at most 256 characters.');
    invalid = true;
  }
  if (!validId(activity)) {
    addIssue(quality, 'ACTIVITY_MISSING_OR_INVALID', index, 'activity must be a non-empty string of at most 256 characters.');
    invalid = true;
  }
  if (eventTimeMs === null) {
    addIssue(quality, 'TIMESTAMP_MISSING_OR_INVALID', index, 'timestamp must be an ISO-8601 timestamp with an explicit timezone.');
    invalid = true;
  }
  let eventId = null;
  if (event.eventId !== undefined && event.eventId !== null) {
    if (!validId(event.eventId)) {
      addIssue(quality, 'EVENT_ID_INVALID', index, 'eventId must be a non-empty string of at most 256 characters when supplied.');
      invalid = true;
    } else if (seenEventIds.has(event.eventId)) {
      addIssue(quality, 'EVENT_ID_DUPLICATE', index, 'eventId must be unique within the event log.');
      invalid = true;
    } else {
      seenEventIds.add(event.eventId);
      eventId = event.eventId;
    }
  }
  let sequence = null;
  if (event.sequence !== undefined && event.sequence !== null) {
    if (!Number.isSafeInteger(event.sequence) || event.sequence < 0) {
      addIssue(quality, 'SEQUENCE_INVALID', index, 'sequence must be a non-negative safe integer when supplied.');
      invalid = true;
    } else {
      sequence = event.sequence;
    }
  }
  if (invalid) return null;
  return { caseId, activity, timestamp: event.timestamp, timeMs: eventTimeMs, eventId, sequence, inputIndex: index };
}

function compareEvents(a, b) {
  if (a.timeMs !== b.timeMs) return a.timeMs - b.timeMs;
  if (a.sequence !== null && b.sequence !== null && a.sequence !== b.sequence) return a.sequence - b.sequence;
  const aKey = a.eventId ?? '';
  const bKey = b.eventId ?? '';
  if (aKey !== bKey) return aKey < bKey ? -1 : 1;
  if (a.activity !== b.activity) return a.activity < b.activity ? -1 : 1;
  return a.inputIndex - b.inputIndex;
}

function hasAmbiguousEqualTimestampOrder(events, quality) {
  let ambiguous = false;
  for (let i = 0; i < events.length;) {
    let j = i + 1;
    while (j < events.length && events[j].caseId === events[i].caseId && events[j].timeMs === events[i].timeMs) j += 1;
    if (j - i > 1) {
      const tied = events.slice(i, j);
      const sequences = tied.map((event) => event.sequence);
      const allHaveDistinctSequence = sequences.every((value) => value !== null)
        && new Set(sequences).size === sequences.length;
      if (!allHaveDistinctSequence) {
        addIssue(quality, 'AMBIGUOUS_EVENT_ORDER', tied[0].inputIndex,
          `Multiple events for case ${tied[0].caseId} share a timestamp without a complete, unique source sequence.`);
        ambiguous = true;
      }
    }
    i = j;
  }
  return ambiguous;
}

/**
 * Analyze a timestamped, case-centric event log into WITNESS's canonical
 * process-analysis shape. Invalid records are counted and disclosed instead
 * of being silently discarded. Incomplete outputs are diagnostic previews and
 * are explicitly non-comparable for baseline/release evidence.
 *
 * Input schema: witness-process-event-log.v1
 * Event fields: caseId, activity, timestamp; optional eventId and sequence.
 */
export function analyzeProcessEventLog(eventLog, options = {}) {
  if (!isRecord(eventLog)) fail('EVENT_LOG_INVALID', 'Event log must be a JSON object.');
  if (eventLog.schema !== PROCESS_EVENT_LOG_SCHEMA) {
    fail('EVENT_LOG_SCHEMA_INVALID', `Expected schema ${PROCESS_EVENT_LOG_SCHEMA}.`);
  }
  if (!Array.isArray(eventLog.events)) fail('EVENT_LOG_EVENTS_INVALID', 'Event log must contain an events array.');

  const maxEvents = options.maxEvents ?? MAX_PROCESS_EVENTS;
  const maxCases = options.maxCases ?? MAX_PROCESS_CASES;
  const maxVariants = options.maxVariants ?? MAX_PROCESS_VARIANTS;
  for (const [name, value] of [['maxEvents', maxEvents], ['maxCases', maxCases], ['maxVariants', maxVariants]]) {
    if (!Number.isSafeInteger(value) || value < 0) fail('PROCESS_LIMIT_INVALID', `${name} must be a non-negative safe integer.`);
  }
  if (eventLog.events.length > maxEvents) {
    fail('EVENT_LIMIT_EXCEEDED', `Event log contains ${eventLog.events.length} events; limit is ${maxEvents}.`, { actual: eventLog.events.length, limit: maxEvents });
  }
  if (eventLog.runId !== undefined && !validId(eventLog.runId)) {
    fail('RUN_ID_INVALID', 'runId must be a non-empty string of at most 256 characters when supplied.');
  }
  if (eventLog.observedAt !== undefined && eventLog.observedAt !== null && parseTimestamp(eventLog.observedAt) === null) {
    fail('OBSERVED_AT_INVALID', 'observedAt must be an ISO-8601 timestamp with an explicit timezone when supplied.');
  }

  const activityLabelPolicy = eventLog.source?.activityLabelPolicy;
  if (activityLabelPolicy !== undefined && !validId(activityLabelPolicy)) {
    fail('ACTIVITY_LABEL_POLICY_INVALID', 'source.activityLabelPolicy must be a non-empty string of at most 256 characters when supplied.');
  }

  const quality = { issueCount: 0, issueCodes: new Set(), issues: [] };
  if (eventLog.extraction?.status === 'incomplete' || eventLog.extraction?.structurallyValid === false) {
    addIssue(quality, 'SOURCE_ADAPTER_MARKED_INCOMPLETE', null, 'The source adapter explicitly marked extraction as incomplete or structurally invalid.');
  }
  const seenEventIds = new Set();
  const events = [];
  for (let index = 0; index < eventLog.events.length; index += 1) {
    const event = normalizeEvent(eventLog.events[index], index, seenEventIds, quality);
    if (event) events.push(event);
  }
  if (events.length === 0) addIssue(quality, 'NO_VALID_EVENTS', null, 'No valid events are available for process analysis.');

  const byCase = new Map();
  for (const event of events) {
    if (!byCase.has(event.caseId)) byCase.set(event.caseId, []);
    byCase.get(event.caseId).push(event);
  }
  if (byCase.size > maxCases) {
    fail('CASE_LIMIT_EXCEEDED', `Event log contains ${byCase.size} cases; limit is ${maxCases}.`, { actual: byCase.size, limit: maxCases });
  }

  const cases = [...byCase.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const orderedEvents = [];
  let ambiguousOrder = false;
  for (const [, caseEvents] of cases) {
    caseEvents.sort(compareEvents);
    if (hasAmbiguousEqualTimestampOrder(caseEvents, quality)) ambiguousOrder = true;
    orderedEvents.push(...caseEvents);
  }

  const variantMap = new Map();
  const activityStats = new Map();
  const transitionStats = new Map();
  const caseDurations = [];
  const waitingDurations = [];
  let reworkCount = 0;
  let directSelfLoopCount = 0;
  let caseCountWithRepeatedActivity = 0;
  let timedCaseCount = 0;

  for (const [caseId, caseEvents] of cases) {
    const activities = caseEvents.map((event) => event.activity);
    const variantSignature = stableJson(activities);
    const variantId = hash(variantSignature);
    let variant = variantMap.get(variantId);
    if (!variant) {
      variant = { variantId, activities, frequency: 0 };
      variantMap.set(variantId, variant);
      if (variantMap.size > maxVariants) {
        fail('VARIANT_LIMIT_EXCEEDED', `Event log produces more than ${maxVariants} variants.`, { limit: maxVariants });
      }
    } else if (stableJson(variant.activities) !== variantSignature) {
      // Defensive collision guard, even though a SHA-256 prefix collision is unlikely.
      fail('VARIANT_ID_COLLISION', 'Distinct activity sequences produced the same variant ID.');
    }
    variant.frequency += 1;

    const counts = new Map();
    for (const activity of activities) counts.set(activity, (counts.get(activity) ?? 0) + 1);
    const repeats = [...counts.values()].reduce((sum, count) => sum + Math.max(0, count - 1), 0);
    reworkCount += repeats;
    if (repeats > 0) caseCountWithRepeatedActivity += 1;

    for (const [activity, count] of counts) {
      const stat = activityStats.get(activity) ?? { activity, eventCount: 0, caseIds: new Set(), startCount: 0, endCount: 0 };
      stat.eventCount += count;
      stat.caseIds.add(caseId);
      if (activities[0] === activity) stat.startCount += 1;
      if (activities[activities.length - 1] === activity) stat.endCount += 1;
      activityStats.set(activity, stat);
    }
    // start/end counters are per case and activity; repeated start/end labels still count as one case.
    if (caseEvents.length > 0) {
      const duration = caseEvents[caseEvents.length - 1].timeMs - caseEvents[0].timeMs;
      if (duration >= 0) {
        caseDurations.push(duration);
        timedCaseCount += 1;
      }
    }
    for (let index = 1; index < caseEvents.length; index += 1) {
      const previous = caseEvents[index - 1];
      const current = caseEvents[index];
      const wait = current.timeMs - previous.timeMs;
      if (wait < 0) {
        // Sorting should make this impossible; fail closed if the invariant is broken.
        fail('EVENT_ORDER_INVARIANT_BROKEN', 'Ordered case trace contains a negative inter-event duration.');
      }
      waitingDurations.push(wait);
      const key = stableJson([previous.activity, current.activity]);
      const stat = transitionStats.get(key) ?? {
        from: previous.activity,
        to: current.activity,
        frequency: 0,
        caseIds: new Set(),
        waitingMs: []
      };
      stat.frequency += 1;
      stat.caseIds.add(caseId);
      stat.waitingMs.push(wait);
      transitionStats.set(key, stat);
      if (previous.activity === current.activity) directSelfLoopCount += 1;
    }
  }

  const variants = [...variantMap.values()].sort((a, b) => (a.variantId < b.variantId ? -1 : a.variantId > b.variantId ? 1 : 0));
  const transitions = [...transitionStats.values()]
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0) || (a.to < b.to ? -1 : a.to > b.to ? 1 : 0))
    .map((item) => ({
      from: item.from,
      to: item.to,
      frequency: item.frequency,
      caseCount: item.caseIds.size,
      waitingTime: summarizeDurations(item.waitingMs)
    }));
  const activities = [...activityStats.values()]
    .sort((a, b) => (a.activity < b.activity ? -1 : a.activity > b.activity ? 1 : 0))
    .map((item) => ({
      activity: item.activity,
      eventCount: item.eventCount,
      caseCount: item.caseIds.size,
      startCaseCount: item.startCount,
      endCaseCount: item.endCount
    }));

  const complete = quality.issueCount === 0 && orderedEvents.length > 0 && !ambiguousOrder;
  const issueCodes = [...quality.issueCodes].sort();
  const analysis = {
    schema: PROCESS_ANALYSIS_SCHEMA,
    runId: eventLog.runId ?? null,
    observedAt: eventLog.observedAt ?? null,
    // Only present when the source declares it, so analyses of undeclared
    // sources keep their existing shape and fingerprints.
    ...(activityLabelPolicy !== undefined ? { activityLabelPolicy } : {}),
    status: complete ? 'complete' : 'incomplete',
    comparable: complete,
    dataQuality: {
      status: complete ? 'complete' : 'incomplete',
      complete,
      inputEventCount: eventLog.events.length,
      acceptedEventCount: orderedEvents.length,
      rejectedEventCount: eventLog.events.length - events.length,
      issueCount: quality.issueCount,
      issueCodes,
      issues: quality.issues,
      issuesTruncated: quality.issueCount > quality.issues.length,
      orderingAmbiguous: ambiguousOrder
    },
    summary: {
      totalCases: byCase.size,
      totalEvents: orderedEvents.length,
      activityCount: activities.length,
      variantCount: variants.length,
      transitionCount: transitions.length,
      repeatedActivityOccurrences: reworkCount,
      casesWithRepeatedActivities: caseCountWithRepeatedActivity,
      directSelfLoopTransitions: directSelfLoopCount
    },
    variants,
    processModel: {
      activities,
      transitions,
      startActivities: activities.filter((item) => item.startCaseCount > 0).map((item) => ({ activity: item.activity, caseCount: item.startCaseCount })),
      endActivities: activities.filter((item) => item.endCaseCount > 0).map((item) => ({ activity: item.activity, caseCount: item.endCaseCount }))
    },
    performance: {
      cycleTime: summarizeDurations(caseDurations),
      interEventWaitingTime: summarizeDurations(waitingDurations),
      measurementNotes: [
        'Durations are timestamp differences from the supplied event log; they are not causal evidence.',
        'Percentiles use deterministic nearest-rank calculation.',
        'Incomplete event logs are diagnostic only and must not be accepted as comparable baseline evidence.'
      ]
    }
  };
  return analysis;
}
