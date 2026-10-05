import crypto from 'node:crypto';

export const DEEP_BEHAVIOR_SCHEMA = 'witness-deep-behavior.v0';

const EVIDENCE_RANK = Object.freeze({
  hypothesis: 0,
  observed: 1,
  repeated: 2,
  intervention-supported: 3,
  replay-proven: 4,
  full-causal-proof: 5
});

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}

function sha256(value) {
  return crypto.createHash('sha256').update(canonical(value)).digest('hex');
}

function getPath(object, path) {
  const parts = String(path || '').split('.').filter(Boolean);
  let current = object;
  for (const part of parts) {
    if (current == null || typeof current !== 'object' || !(part in current)) {
      return { found: false, value: undefined };
    }
    current = current[part];
  }
  return { found: true, value: current };
}

function same(a, b) {
  return canonical(a) === canonical(b);
}

export function behaviorDigest(value) {
  return sha256(value);
}

export function normalizeBehaviorTimeline(events = []) {
  return events.map((event, index) => ({
    id: String(event.id || 'event:' + (index + 1)),
    sequence: Number.isInteger(event.sequence) ? event.sequence : index + 1,
    kind: String(event.kind || 'observation'),
    actor: String(event.actor || 'unknown'),
    source: String(event.source || 'unknown'),
    name: String(event.name || event.action?.text || event.kind || 'event'),
    beforeState: event.beforeState ? String(event.beforeState) : null,
    afterState: event.afterState ? String(event.afterState) : null,
    semantics: event.semantics && typeof event.semantics === 'object' ? structuredClone(event.semantics) : {},
    interventionRole: event.interventionRole ? String(event.interventionRole) : null,
    evidenceRefs: Array.isArray(event.evidenceRefs) ? [...new Set(event.evidenceRefs.map(String))] : []
  })).sort((a, b) => a.sequence - b.sequence || a.id.localeCompare(b.id));
}

export function findFirstDivergence(baselineEvents = [], variantEvents = []) {
  const baseline = normalizeBehaviorTimeline(baselineEvents);
  const variant = normalizeBehaviorTimeline(variantEvents);
  const length = Math.min(baseline.length, variant.length);

  for (let index = 0; index < length; index += 1) {
    const left = baseline[index];
    const right = variant[index];
    const comparableLeft = {
      kind: left.kind,
      actor: left.actor,
      name: left.name,
      beforeState: left.beforeState,
      afterState: left.afterState,
      semantics: left.semantics
    };
    const comparableRight = {
      kind: right.kind,
      actor: right.actor,
      name: right.name,
      beforeState: right.beforeState,
      afterState: right.afterState,
      semantics: right.semantics
    };
    if (!same(comparableLeft, comparableRight)) {
      return {
        index,
        baselineEventId: left.id,
        variantEventId: right.id,
        commonPrefixLength: index,
        reason: 'trajectory-diverged'
      };
    }
  }

  if (baseline.length !== variant.length) {
    return {
      index: length,
      baselineEventId: baseline[length]?.id || null,
      variantEventId: variant[length]?.id || null,
      commonPrefixLength: length,
      reason: 'trajectory-length-diverged'
    };
  }

  return null;
}

function terminalState(events) {
  const normalized = normalizeBehaviorTimeline(events);
  return normalized.at(-1)?.afterState || null;
}

export function analyzeCounterfactual({ baseline = [], variant = [], intervention = null } = {}) {
  const base = normalizeBehaviorTimeline(baseline);
  const counterfactual = normalizeBehaviorTimeline(variant);
  const divergence = findFirstDivergence(base, counterfactual);
  const changedOutcome = !same(terminalState(base), terminalState(counterfactual));

  let evidenceLevel = 'observed';
  let causalSupport = false;
  if (intervention && changedOutcome && divergence) {
    evidenceLevel = 'intervention-supported';
    causalSupport = true;
  }

  return {
    schema: 'witness-counterfactual.v1',
    baselineDigest: behaviorDigest(base),
    counterfactualDigest: behaviorDigest(counterfactual),
    intervention: intervention ? structuredClone(intervention) : null,
    divergence,
    baselineOutcome: terminalState(base),
    counterfactualOutcome: terminalState(counterfactual),
    changedOutcome,
    causalSupport,
    evidenceLevel
  };
}

function matchesForbiddenState(state, forbiddenState = {}) {
  for (const [path, expected] of Object.entries(forbiddenState)) {
    const actual = getPath(state, path);
    if (!actual.found || !same(actual.value, expected)) return false;
  }
  return true;
}

export function findReachableInvalidStates({
  initialState = {},
  transitions = [],
  invariants = []
} = {}) {
  const reachable = [];
  let state = structuredClone(initialState);

  for (const transition of transitions) {
    state = transition.afterState && typeof transition.afterState === 'object'
      ? structuredClone(transition.afterState)
      : state;

    const violated = invariants.filter((invariant) =>
      invariant &&
      invariant.type === 'forbidden-state' &&
      matchesForbiddenState(state, invariant.forbiddenState)
    );

    for (const invariant of violated) {
      reachable.push({
        invariantId: String(invariant.id),
        transitionId: String(transition.id),
        state: structuredClone(state),
        classification: 'REACHED',
        evidenceRefs: Array.isArray(transition.evidenceRefs) ? [...transition.evidenceRefs] : []
      });
    }
  }

  return {
    schema: 'witness-reachability-analysis.v1',
    reachableInvalidStates: reachable,
    summary: {
      reachableInvalidStates: reachable.length
    }
  };
}

export function minimizePath(events = [], isInvalid = () => false) {
  const original = [...events];
  if (!isInvalid(original)) {
    return {
      events: original,
      testedCandidates: 0,
      minimality: 'not-applicable'
    };
  }

  let current = [...original];
  let testedCandidates = 0;
  let changed = true;

  while (changed && current.length > 1) {
    changed = false;
    for (let index = 0; index < current.length; index += 1) {
      const candidate = current.slice(0, index).concat(current.slice(index + 1));
      testedCandidates += 1;
      if (isInvalid(candidate)) {
        current = candidate;
        changed = true;
        break;
      }
    }
  }

  return {
    events: current,
    testedCandidates,
    minimality: 'bounded-greedy',
    originalLength: original.length,
    minimizedLength: current.length
  };
}

export function classifyCausalClaim({
  observed = false,
  repeated = false,
  interventionChangedOutcome = false,
  replayReproduced = false,
  fullProof = false
} = {}) {
  let level = 'hypothesis';
  if (observed) level = 'observed';
  if (repeated) level = 'repeated';
  if (interventionChangedOutcome) level = 'intervention-supported';
  if (replayReproduced) level = 'replay-proven';
  if (fullProof) level = 'full-causal-proof';

  return {
    level,
    rank: EVIDENCE_RANK[level],
    canUseWordCause: ['intervention-supported', 'replay-proven', 'full-causal-proof'].includes(level),
    limitations: level === 'full-causal-proof'
      ? []
      : ['claim is not a complete causal proof']
  };
}

export function buildBehavioralArchaeology(revisions = []) {
  const rows = [...revisions].map((revision, index) => ({
    index,
    revision: String(revision.revision || revision.commit || 'revision:' + index),
    behaviorDigest: String(revision.behaviorDigest || ''),
    stateDigest: String(revision.stateDigest || ''),
    findingDigest: String(revision.findingDigest || ''),
    bad: Boolean(revision.bad)
  }));

  const changes = [];
  for (let index = 1; index < rows.length; index += 1) {
    const previous = rows[index - 1];
    const current = rows[index];
    if (
      previous.behaviorDigest !== current.behaviorDigest ||
      previous.stateDigest !== current.stateDigest ||
      previous.findingDigest !== current.findingDigest
    ) {
      changes.push({
        fromRevision: previous.revision,
        toRevision: current.revision,
        classification: 'behavior-changed-between'
      });
    }
  }

  const firstBadIndex = rows.findIndex((row) => row.bad);
  const priorGoodIndex = firstBadIndex > 0 ? firstBadIndex - 1 : null;

  return {
    schema: 'witness-behavior-archaeology.v1',
    firstKnownBadRevision: firstBadIndex >= 0 ? rows[firstBadIndex].revision : null,
    introductionWindow: priorGoodIndex == null
      ? null
      : {
          lastKnownGood: rows[priorGoodIndex].revision,
          firstKnownBad: rows[firstBadIndex].revision
        },
    changes,
    historyLength: rows.length,
    limitation: firstBadIndex >= 0 ? 'historical localization is not by itself causal proof' : null
  };
}
