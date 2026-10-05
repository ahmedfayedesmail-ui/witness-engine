import { behaviorDigest, normalizeBehaviorTimeline } from './deep-behavioral.js';

export const SAFE_INTERVENTION_TYPES = Object.freeze([
  'delay-event',
  'reorder-events',
  'duplicate-event-replay',
  'bounded-retry',
  'controlled-concurrency',
  'read-only-fault-timing',
  'session-separation',
  'provider-response-replay',
  'fixture-response-substitution'
]);

const DEFAULT_DELAY_BUCKETS = Object.freeze([250, 1000, 5000]);

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}

function eventById(events, id) {
  return events.find((event) => String(event.id) === String(id)) || null;
}

function replaySafe(event) {
  return event?.semantics?.safeForReplay === true
    && event?.semantics?.destructive !== true
    && event?.semantics?.productionMutation !== true;
}

function sideEffectClass(event) {
  return String(event?.semantics?.sideEffect || 'unknown');
}

export function validateIntervention(intervention = {}, { events = [], environment = 'unknown' } = {}) {
  const errors = [];
  const type = String(intervention.type || '');

  if (!SAFE_INTERVENTION_TYPES.includes(type)) errors.push('INTERVENTION_TYPE_NOT_ALLOWED');
  if (intervention.bounded !== true) errors.push('INTERVENTION_NOT_BOUNDED');
  if (intervention.safe !== true) errors.push('INTERVENTION_NOT_MARKED_SAFE');
  if (environment === 'production' || intervention.production === true) errors.push('PRODUCTION_INTERVENTION_FORBIDDEN');

  const ids = [];
  for (const key of ['eventId', 'firstEventId', 'secondEventId', 'targetEventId']) {
    if (intervention[key] != null) ids.push(String(intervention[key]));
  }
  for (const id of ids) {
    const event = eventById(events, id);
    if (!event) errors.push('EVENT_NOT_FOUND:' + id);
    else if (!replaySafe(event)) errors.push('EVENT_NOT_REPLAY_SAFE:' + id);
  }

  if (type === 'delay-event' && (!Number.isFinite(intervention.delayMs) || intervention.delayMs <= 0)) {
    errors.push('INVALID_DELAY');
  }
  if ((type === 'reorder-events' || type === 'controlled-concurrency')
      && (!intervention.firstEventId || !intervention.secondEventId)) {
    errors.push('EVENT_PAIR_REQUIRED');
  }
  if (type === 'duplicate-event-replay' && environment !== 'fixture') errors.push('DUPLICATE_REPLAY_FIXTURE_ONLY');
  if (type === 'provider-response-replay' && environment === 'production') errors.push('PROVIDER_REPLAY_PRODUCTION_FORBIDDEN');

  return {
    valid: errors.length === 0,
    type,
    errors
  };
}

export function areEventsCommutable(first, second) {
  if (!first || !second || String(first.id) === String(second.id)) return false;

  const firstDeps = new Set(Array.isArray(first.semantics?.dependsOn) ? first.semantics.dependsOn.map(String) : []);
  const secondDeps = new Set(Array.isArray(second.semantics?.dependsOn) ? second.semantics.dependsOn.map(String) : []);
  if (firstDeps.has(String(second.id)) || secondDeps.has(String(first.id))) return false;

  if (first.semantics?.commutative === true && second.semantics?.commutative === true) return true;

  const firstSideEffect = sideEffectClass(first);
  const secondSideEffect = sideEffectClass(second);
  const bothReadOnly = firstSideEffect === 'read-only' && secondSideEffect === 'read-only';
  const sameResource = first.semantics?.resourceKey && second.semantics?.resourceKey
    && String(first.semantics.resourceKey) === String(second.semantics.resourceKey);

  if (sameResource) return bothReadOnly;
  return bothReadOnly;
}

function addCandidate(candidates, pruned, intervention, events, environment) {
  const validation = validateIntervention(intervention, { events, environment });
  if (!validation.valid) {
    pruned.push({ intervention: structuredClone(intervention), reasons: validation.errors });
    return;
  }
  const signature = behaviorDigest({
    eventIds: events.map((event) => event.id),
    intervention
  });
  if (candidates.some((candidate) => candidate.signature === signature)) return;
  candidates.push({
    branchId: 'cf:' + signature.slice(0, 20),
    signature,
    intervention: structuredClone(intervention),
    execution: 'not-run'
  });
}

export async function executeCounterfactualPlan({
  plan = null,
  branchId = null,
  events = [],
  environment = 'unknown',
  execute = null
} = {}) {
  if (!plan || plan.schema !== 'witness-counterfactual-plan.v1') {
    return { execution: 'blocked', valid: false, reason: 'INVALID_PLAN' };
  }
  if (plan.execution !== 'not-run' || plan.safety !== 'fail-closed') {
    return { execution: 'blocked', valid: false, reason: 'PLAN_NOT_EXECUTABLE' };
  }
  if (environment !== 'fixture') {
    return { execution: 'blocked', valid: false, reason: 'FIXTURE_EXECUTION_ONLY' };
  }
  if (typeof execute !== 'function') {
    return { execution: 'blocked', valid: false, reason: 'EXECUTOR_REQUIRED' };
  }

  const candidate = (plan.candidates || []).find((item) => item.branchId === branchId);
  if (!candidate) {
    return { execution: 'blocked', valid: false, reason: 'CANDIDATE_NOT_FOUND' };
  }

  const validation = validateIntervention(candidate.intervention, { events, environment });
  if (!validation.valid) {
    return {
      execution: 'blocked',
      valid: false,
      reason: 'INTERVENTION_BLOCKED',
      errors: validation.errors
    };
  }

  const normalized = normalizeBehaviorTimeline(events);
  const baselineDigest = behaviorDigest(normalized);
  if (baselineDigest !== plan.baselineDigest) {
    return {
      execution: 'blocked',
      valid: false,
      reason: 'BASELINE_DIGEST_MISMATCH',
      expected: plan.baselineDigest,
      actual: baselineDigest
    };
  }

  let output;
  try {
    output = await execute({
      branchId: candidate.branchId,
      intervention: structuredClone(candidate.intervention),
      baselineEvents: structuredClone(normalized)
    });
  } catch (error) {
    return {
      execution: 'failed',
      valid: false,
      reason: 'EXECUTOR_FAILED',
      error: String(error?.message || error || 'unknown error').slice(0, 1200)
    };
  }

  const counterfactualEvents = Array.isArray(output?.counterfactualEvents)
    ? normalizeBehaviorTimeline(output.counterfactualEvents)
    : null;
  if (!counterfactualEvents) {
    return { execution: 'failed', valid: false, reason: 'COUNTERFACTUAL_EVENTS_MISSING' };
  }

  return {
    schema: 'witness-counterfactual-execution.v1',
    execution: 'completed',
    valid: true,
    branchId: candidate.branchId,
    planId: plan.planId || null,
    planLimits: plan.summary ? {
      maxBranches: plan.summary.maxBranches ?? null,
      maxDepth: plan.summary.maxDepth ?? null,
      maxInterventionsPerBranch: plan.summary.maxInterventionsPerBranch ?? null,
      budgetExhausted: Boolean(plan.summary.budgetExhausted),
      exhaustiveWithinBounds: Boolean(plan.exhaustiveWithinBounds)
    } : null,
    intervention: structuredClone(candidate.intervention),
    baselineDigest,
    counterfactualDigest: behaviorDigest(counterfactualEvents),
    baselineEvents: normalized,
    counterfactualEvents,
    stateSnapshots: Array.isArray(output.stateSnapshots)
      ? output.stateSnapshots.map((snapshot) => ({
          eventId: String(snapshot.eventId),
          state: structuredClone(snapshot.state),
          evidenceRefs: Array.isArray(snapshot.evidenceRefs)
            ? [...new Set(snapshot.evidenceRefs.map(String))]
            : []
        }))
      : [],
    executorEvidenceRefs: Array.isArray(output.evidenceRefs)
      ? [...new Set(output.evidenceRefs.map(String))]
      : []
  };
}

export function planCounterfactualExploration({
  events = [],
  environment = 'unknown',
  maxBranches = 24,
  maxDepth = 4,
  maxInterventionsPerBranch = 1,
  delayBuckets = DEFAULT_DELAY_BUCKETS
} = {}) {
  const normalized = normalizeBehaviorTimeline(events);
  const candidates = [];
  const pruned = [];
  const safeEvents = normalized.filter(replaySafe);

  const branchBound = Math.max(0, Math.floor(maxBranches));
  const depthBound = Math.max(0, Math.floor(maxDepth));
  const interventionBound = Math.max(0, Math.floor(maxInterventionsPerBranch));
  let candidateChecks = 0;
  let budgetExhausted = false;

  const consider = (intervention) => {
    if (candidates.length >= branchBound) {
      budgetExhausted = true;
      return;
    }
    if (interventionBound < 1 || depthBound < 1) {
      budgetExhausted = true;
      return;
    }
    candidateChecks += 1;
    addCandidate(candidates, pruned, intervention, normalized, environment);
    if (candidates.length >= branchBound) budgetExhausted = true;
  };

  for (const event of safeEvents) {
    for (const delayMs of delayBuckets) {
      if (!Number.isFinite(delayMs) || delayMs <= 0) continue;
      consider({
        type: 'delay-event',
        eventId: event.id,
        delayMs,
        bounded: true,
        safe: true
      });
      if (candidates.length >= branchBound) break;
    }
    if (candidates.length >= branchBound) break;
  }

  if (candidates.length < branchBound) {
    for (let index = 0; index < safeEvents.length - 1; index += 1) {
      const first = safeEvents[index];
      const second = safeEvents[index + 1];
      if (!areEventsCommutable(first, second)) {
        pruned.push({
          intervention: {
            type: 'reorder-events',
            firstEventId: first.id,
            secondEventId: second.id,
            bounded: true,
            safe: true
          },
          reasons: ['EVENTS_NOT_COMMUTABLE']
        });
        continue;
      }
      consider({
        type: 'reorder-events',
        firstEventId: first.id,
        secondEventId: second.id,
        bounded: true,
        safe: true
      });
      if (candidates.length >= branchBound) break;
    }
  }

  if (environment === 'fixture' && candidates.length < branchBound) {
    for (const event of safeEvents) {
      consider({
        type: 'duplicate-event-replay',
        eventId: event.id,
        bounded: true,
        safe: true,
        safeFixtureOnly: true
      });
      if (candidates.length >= branchBound) break;
    }
  }

  return {
    schema: 'witness-counterfactual-plan.v1',
    baselineDigest: behaviorDigest(normalized),
    execution: 'not-run',
    safety: 'fail-closed',
    candidates,
    pruned,
    summary: {
      candidateChecks,
      planned: candidates.length,
      pruned: pruned.length,
      maxBranches: branchBound,
      maxDepth: depthBound,
      maxInterventionsPerBranch: interventionBound,
      budgetExhausted,
      failClosed: true
    },
    exhaustiveWithinBounds: !budgetExhausted
  };
}
