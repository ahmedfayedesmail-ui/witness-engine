import { createHash } from 'node:crypto';
import { PROCESS_EVENT_LOG_SCHEMA } from './process-mining.js';

export const PROCESS_RUN_ADAPTER_SCHEMA = 'witness-process-run-adapter.v1';
export const SUPPORTED_WITNESS_SCAN_SCHEMA = 'witness-scan.v5';
// Activity labels from different policies name the same behavior differently,
// so the policy is recorded and downstream comparisons refuse to mix them.
export const ACTIVITY_LABEL_POLICY_KIND_STATUS = 'witness-run:type-kind-status.v1';
export const ACTIVITY_LABEL_POLICY_WITH_ACTION_TEXT = 'witness-run:type-kind-status-action-text.v1';

export class ProcessRunAdapterError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ProcessRunAdapterError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function fail(code, message, details) {
  throw new ProcessRunAdapterError(code, message, details);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asBoundedId(value, field, max = 256) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > max) {
    fail('WITNESS_RUN_INVALID', `${field} must be a non-empty string of at most ${max} characters.`, { field });
  }
  return value;
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function safeSegment(value, fallback = 'unknown') {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return normalized || fallback;
}

function validObservedAt(value) {
  if (typeof value !== 'string') return false;
  const isoWithZone = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|([+-])([01]\d|2[0-3]):([0-5]\d))$/;
  if (!isoWithZone.test(value) || !Number.isFinite(Date.parse(value))) return false;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T/);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1];
}

function selectObservationTimestamp(transition) {
  // Deliberately accept only the top-level field whose meaning is defined as
  // the timestamp at the WITNESS observation boundary. Never fall back to run
  // start/end time, wall-clock adapter time, snapshot time, or domain timestamps.
  if (Object.prototype.hasOwnProperty.call(transition, 'observedAt')) {
    return { value: transition.observedAt ?? null, source: 'transition.observedAt' };
  }
  return { value: null, source: null };
}

function eventActivity(transition, { includeActionText = false } = {}) {
  const action = isRecord(transition.action) ? transition.action : {};
  const type = safeSegment(transition.type, 'journey-action');
  const kind = safeSegment(action.kind, 'unknown-action');
  const status = safeSegment(transition.status, 'unknown-outcome');
  const parts = [type, kind, status];
  if (includeActionText && typeof action.text === 'string' && action.text.trim()) {
    // Optional by design: visible labels can contain customer or account data.
    parts.push(safeSegment(action.text, 'label').slice(0, 64));
  }
  return parts.join(':').slice(0, 256);
}

/**
 * Convert an actual WITNESS scan result into a case-centric process event log.
 *
 * Each case is one observed WITNESS run/persona session, not a claimed ERP
 * business object. The adapter preserves source pointers, uses only explicitly
 * recorded observation timestamps, and leaves unavailable timestamps null so
 * the downstream analyzer marks the log incomplete/non-comparable.
 */
export function buildProcessEventLogFromRun(result, options = {}) {
  if (!isRecord(result)) fail('WITNESS_RUN_INVALID', 'WITNESS result must be a JSON object.');
  if (result.schema !== SUPPORTED_WITNESS_SCAN_SCHEMA) {
    fail('WITNESS_RUN_SCHEMA_UNSUPPORTED', `Expected ${SUPPORTED_WITNESS_SCAN_SCHEMA}; received ${String(result.schema ?? 'no schema')}.`, {
      expected: SUPPORTED_WITNESS_SCAN_SCHEMA,
      actual: result.schema ?? null
    });
  }
  const runId = asBoundedId(result.runId, 'runId');
  if (!Array.isArray(result.pages)) fail('WITNESS_RUN_PAGES_INVALID', 'WITNESS scan result must contain a pages array.');

  const includeActionText = options.includeActionText === true;
  const events = [];
  const missingTimestampRefs = [];
  let candidateTransitionCount = 0;
  let malformedTransitionCount = 0;

  for (let pageIndex = 0; pageIndex < result.pages.length; pageIndex += 1) {
    const page = result.pages[pageIndex];
    if (!isRecord(page)) {
      fail('WITNESS_RUN_PAGE_INVALID', `Page at index ${pageIndex} must be an object.`, { pageIndex });
    }
    if (page.transitions === undefined || page.transitions === null) continue;
    if (!Array.isArray(page.transitions)) {
      fail('WITNESS_RUN_TRANSITIONS_INVALID', `Page at index ${pageIndex} has a non-array transitions field.`, { pageIndex });
    }
    for (let transitionIndex = 0; transitionIndex < page.transitions.length; transitionIndex += 1) {
      const transition = page.transitions[transitionIndex];
      if (!isRecord(transition)) {
        fail('WITNESS_RUN_TRANSITION_INVALID', `Transition at page ${pageIndex}, index ${transitionIndex} must be an object.`, {
          pageIndex, transitionIndex
        });
      }
      candidateTransitionCount += 1;
      const persona = transition.persona ?? page.persona;
      if (typeof persona !== 'string' || persona.trim().length === 0 || persona.length > 128) {
        fail('WITNESS_RUN_PERSONA_INVALID', `Transition at page ${pageIndex}, index ${transitionIndex} has no valid persona.`, {
          pageIndex, transitionIndex
        });
      }
      const caseId = `witness-session:${sha256(`${runId}\0${persona}`).slice(0, 32)}`;
      const eventId = `witness-event:${sha256(`${runId}\0${pageIndex}\0${transitionIndex}`).slice(0, 48)}`;
      const timestamp = selectObservationTimestamp(transition);
      const sourceRef = {
        runId,
        pageIndex,
        transitionIndex,
        persona,
        timestampField: timestamp.source
      };
      if (timestamp.value === null || timestamp.value === undefined) {
        missingTimestampRefs.push({ pageIndex, transitionIndex, persona });
      } else if (!validObservedAt(timestamp.value)) {
        malformedTransitionCount += 1;
      }

      const event = {
        caseId,
        activity: eventActivity(transition, { includeActionText }),
        timestamp: timestamp.value,
        eventId,
        sourceRef
      };
      if (Number.isSafeInteger(transition.observedSequence) && transition.observedSequence >= 0) {
        // This field must be a source observation sequence unique within a case;
        // generic `sequence` fields can have unrelated domain semantics.
        event.sequence = transition.observedSequence;
      }
      events.push(event);
    }
  }

  let sourceObservedAt = null;
  if (result.observedAt !== undefined && result.observedAt !== null) {
    if (!validObservedAt(result.observedAt)) {
      fail('WITNESS_RUN_OBSERVED_AT_INVALID', 'Run-level observedAt must be an ISO-8601 timestamp with an explicit timezone when supplied.');
    }
    sourceObservedAt = result.observedAt;
  }
  const timestampIssueCount = missingTimestampRefs.length + malformedTransitionCount;
  const completeness = timestampIssueCount === 0 && events.length > 0 ? 'complete' : 'incomplete';
  return {
    schema: PROCESS_EVENT_LOG_SCHEMA,
    runId,
    observedAt: sourceObservedAt,
    source: {
      schema: result.schema,
      runId,
      adapterSchema: PROCESS_RUN_ADAPTER_SCHEMA,
      semanticScope: 'witness-exploration-session',
      timestampPolicy: 'explicit-observedAt-only',
      activityLabelPolicy: includeActionText ? ACTIVITY_LABEL_POLICY_WITH_ACTION_TEXT : ACTIVITY_LABEL_POLICY_KIND_STATUS
    },
    extraction: {
      status: completeness,
      candidateTransitionCount,
      eventCount: events.length,
      missingObservationTimestampCount: missingTimestampRefs.length,
      malformedObservationTimestampCount: malformedTransitionCount,
      timestampIssues: timestampIssueCount,
      warnings: [
        ...(missingTimestampRefs.length ? ['Some transitions do not contain an explicit observation-boundary timestamp; no fallback timestamp was synthesized.'] : []),
        ...(malformedTransitionCount ? ['Some transitions contain invalid observation-boundary timestamps and will be rejected by process analysis.'] : []),
        ...(events.length === 0 ? ['No transitions were available to extract from the WITNESS run.'] : [])
      ],
      missingTimestampRefs: missingTimestampRefs.slice(0, 100)
    },
    events
  };
}
