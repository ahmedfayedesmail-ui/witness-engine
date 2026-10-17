import { behaviorDigest, normalizeBehaviorTimeline, analyzeCounterfactual } from './deep-behavioral.js';
import { buildCausalEvidenceBridge } from './causal-evidence-bridge.js';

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

  const normalized = normalizeBehaviorTimeline(events);
  const validation = validateIntervention(candidate.intervention, { events: normalized, environment });
  if (!validation.valid) {
    return {
      execution: 'blocked',
      valid: false,
      reason: 'INTERVENTION_BLOCKED',
      errors: validation.errors
    };
  }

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

export function executeCounterfactualLab({
  baselineEvents = [],
  intervention = null,
  environment = 'unknown',
  executor = null,
  maxBranches = 24,
  maxDepth = 4,
  maxInterventionsPerBranch = 1,
  delayBuckets = DEFAULT_DELAY_BUCKETS
} = {}) {
  // Validate inputs synchronously
  if (!Array.isArray(baselineEvents)) {
    throw new Error('baselineEvents must be an array');
  }

  if (intervention == null || typeof intervention !== 'object') {
    throw new Error('intervention must be a non-null object');
  }

  if (executor == null || typeof executor !== 'function') {
    throw new Error('executor must be a function');
  }

  // Return a promise for the async execution logic
  return (async () => {
    // Step 1: Validate the intervention
    const interventionValidation = validateIntervention(intervention, { events: baselineEvents, environment });
    if (!interventionValidation.valid) {
      let reason = interventionValidation.errors[0];
      if (baselineEvents.length === 0 && interventionValidation.errors.length > 0 && interventionValidation.errors[0].startsWith('EVENT_NOT_FOUND:')) {
        reason = 'INTERVENTION_VALIDATION_FAILED';
      }
      return {
        schema: 'witness-counterfactual-lab-result.v1',
        status: 'blocked',
        reason: reason,
        errors: interventionValidation.errors,
        baseline: {
          events: baselineEvents,
          digest: behaviorDigest(normalizeBehaviorTimeline(baselineEvents))
        },
        counterfactual: null,
        analysis: null,
        evidence: {
          assumptions: ['Intervention validation failed'],
          uncertainties: [],
          references: []
        }
      };
    }

    // Step 2: Create a plan for exploring counterfactuals
    const plan = planCounterfactualExploration({
      events: baselineEvents,
      environment,
      maxBranches,
      maxDepth,
      maxInterventionsPerBranch,
      delayBuckets
    });

    // Step 3: Find the candidate that matches our intervention (or closest match)
    let targetCandidate = null;
    let bestMatchScore = -1;

    for (const candidate of plan.candidates || []) {
      // Simple matching: compare intervention types and key parameters
      let score = 0;
      if (candidate.intervention.type === intervention.type) score += 10;

      // Check for key parameter matches
      const keysToCheck = ['eventId', 'firstEventId', 'secondEventId', 'targetEventId', 'delayMs'];
      for (const key of keysToCheck) {
        if (intervention[key] != null && candidate.intervention[key] === intervention[key]) {
          score += 5;
        }
      }

      if (score > bestMatchScore) {
        bestMatchScore = score;
        targetCandidate = candidate;
      }
    }

    // If no exact match found, use the first candidate (best effort)
    if (!targetCandidate && plan.candidates.length > 0) {
      targetCandidate = plan.candidates[0];
    }

    if (!targetCandidate) {
      return {
        schema: 'witness-counterfactual-lab-result.v1',
        status: 'blocked',
        reason: 'NO_VALID_INTERVENTIONS_FOUND',
        baseline: {
          events: baselineEvents,
          digest: behaviorDigest(normalizeBehaviorTimeline(baselineEvents))
        },
        counterfactual: null,
        analysis: null,
        evidence: {
          assumptions: ['No valid interventions could be generated from baseline'],
          uncertainties: [],
          references: []
        }
      };
    }

    // Step 4: Execute the selected intervention
    const executionResult = await executeCounterfactualPlan({
      plan,
      branchId: targetCandidate.branchId,
      events: baselineEvents,
      environment,
      execute: executor
    });

    if (!executionResult.valid) {
      // Map specific execution failure reasons to generic lab reason for consistency
      let reason = executionResult.reason;
      if (reason === 'EXECUTOR_FAILED') {
        reason = 'COUNTERFACTUAL_EXECUTION_FAILED';
      }
      const baselineTimeline = normalizeBehaviorTimeline(baselineEvents);
      return {
        schema: 'witness-counterfactual-lab-result.v1',
        status: 'execution-failed',
        reason: reason || 'COUNTERFACTUAL_EXECUTION_FAILED',
        error: executionResult.error,
        baseline: {
          events: baselineEvents,
          digest: behaviorDigest(baselineTimeline),
          timeline: baselineTimeline
        },
        counterfactual: null,
        analysis: null,
        evidence: {
          assumptions: ['Counterfactual execution failed'],
          uncertainties: [],
          references: []
        }
      };
    }

    // Step 5: Analyze the results using deep behavioral analysis
    const baselineTimeline = normalizeBehaviorTimeline(baselineEvents);
    const counterfactualTimeline = normalizeBehaviorTimeline(executionResult.counterfactualEvents || []);

    const analysis = analyzeCounterfactual({
      baseline: baselineTimeline,
      variant: counterfactualTimeline,
      intervention: targetCandidate.intervention
    });

    // Step 6: Build causal evidence bridge if we have sufficient data
    const evidenceBridge = buildCausalEvidenceBridge({
      historicalWindow: null, // We don't have historical window data in this simple case
      counterfactualExecution: {
        ...executionResult,
        baselineEvents: baselineTimeline,
        counterfactualDigest: behaviorDigest(executionResult.counterfactualEvents || [])
      },
      replayEvidence: null,
      invalidStateEvidence: null
    });

    // Step 7: Construct the final result with proper evidence tracking
    const baselineDigest = behaviorDigest(baselineTimeline);
    const counterfactualDigest = executionResult.valid ? behaviorDigest(executionResult.counterfactualEvents || []) : null;

    return {
      schema: 'witness-counterfactual-lab-result.v1',
      status: executionResult.valid ? 'completed' : 'failed',
      intervention: {
        ...targetCandidate.intervention,
        branchId: targetCandidate.branchId
      },
      baseline: {
        events: baselineEvents,
        digest: baselineDigest,
        timeline: baselineTimeline
      },
      counterfactual: executionResult.valid ? {
        events: executionResult.counterfactualEvents,
        digest: counterfactualDigest,
        timeline: executionResult.counterfactualEvents
      } : null,
      analysis: analysis,
      evidenceBridge: evidenceBridge,
      evidence: {
        assumptions: [
          `Intervention type: ${targetCandidate.intervention.type}`,
          `Environment: ${environment}`,
          'Baseline events accurately represent observed behavior',
          'Counterfactual execution accurately models intervention effects'
        ],
        uncertainties: [
          'Exact behavioral response to intervention may vary based on hidden state',
          'Environmental factors not captured in baseline may affect outcome',
          'Interaction effects with other concurrent events not modeled'
        ],
        references: [
          ...(executionResult.executorEvidenceRefs || []),
          ...(executionResult.stateSnapshots.flatMap(s => s.evidenceRefs || []) || [])
        ].filter(Boolean)
      },
      metadata: {
        planSummary: plan.summary,
        executionDetails: {
          branchId: targetCandidate.branchId,
          candidateIndex: plan.candidates.indexOf(targetCandidate)
        },
        timestamps: {
          created: new Date().toISOString()
        }
      }
    };
  })();
}