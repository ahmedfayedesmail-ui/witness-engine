import crypto from 'node:crypto';

export const DEEP_BEHAVIOR_SCHEMA = 'witness-deep-behavior.v0';

const EVIDENCE_RANK = Object.freeze({
  hypothesis: 0,
  observed: 1,
  repeated: 2,
  'intervention-supported': 3,
  'replay-proven': 4,
  'full-causal-proof': 5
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
    if (current == null || typeof current !== 'object' || !(part in current)) return { found: false, value: undefined };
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
      return { index, baselineEventId: left.id, variantEventId: right.id, commonPrefixLength: index, reason: 'trajectory-diverged' };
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

export function stateViolatesForbiddenInvariant(state, invariant) {
  return Boolean(invariant && invariant.type === 'forbidden-state' && state && typeof state === 'object'
    && matchesForbiddenState(state, invariant.forbiddenState));
}

export function findReachableInvalidStates({ initialState = {}, transitions = [], invariants = [] } = {}) {
  const reachable = [];
  const startState = structuredClone(initialState);
  let state = structuredClone(initialState);
  const path = [];

  for (const transition of transitions) {
    state = transition.afterState && typeof transition.afterState === 'object' ? structuredClone(transition.afterState) : state;
    path.push({
      eventId: String(transition.id),
      state: structuredClone(state),
      stateDigest: behaviorDigest(state),
      evidenceRefs: Array.isArray(transition.evidenceRefs) ? [...new Set(transition.evidenceRefs.map(String))] : []
    });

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
        evidenceRefs: Array.isArray(transition.evidenceRefs) ? [...transition.evidenceRefs] : [],
        path: {
          startState: structuredClone(startState),
          startStateDigest: behaviorDigest(startState),
          events: structuredClone(path)
        }
      });
    }
  }

  return {
    schema: 'witness-reachability-analysis.v1',
    reachableInvalidStates: reachable,
    summary: { reachableInvalidStates: reachable.length }
  };
}

export function minimizePath(events = [], isInvalid = () => false) {
  const original = [...events];
  if (!isInvalid(original)) return { events: original, testedCandidates: 0, minimality: 'not-applicable' };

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
    canUseWordCause: ['replay-proven', 'full-causal-proof'].includes(level),
    limitations: level === 'full-causal-proof' ? [] : ['claim is not a complete causal proof']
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
      : { lastKnownGood: rows[priorGoodIndex].revision, firstKnownBad: rows[firstBadIndex].revision },
    changes,
    historyLength: rows.length,
    limitation: firstBadIndex >= 0 ? 'historical localization is not by itself causal proof' : null
  };
}


function normalizeGitRevision(commit = {}) {
  const sha = String(commit.sha || commit.revision || '');
  return {
    revision: sha || String(commit.revision || ''),
    sha: sha || null,
    timestamp: commit.timestamp || commit.date || null,
    message: commit.message || commit.subject || null
  };
}

function matchMemoryRunToCommit(run, commit) {
  const stored = String(run?.repositoryHead || '');
  const sha = String(commit?.sha || '');
  if (!stored || !sha) return false;
  return sha === stored || sha.startsWith(stored) || stored.startsWith(sha);
}

export function buildBehavioralArchaeologyFromMemory({
  memory = null,
  gitHistory = [],
  badPredicate = null
} = {}) {
  const runs = Array.isArray(memory?.runs) ? memory.runs : [];
  const observedRuns = runs.filter((run) => run?.behaviorDigest && run?.repositoryHead);

  const isBad = typeof badPredicate === 'function'
    ? badPredicate
    : (run) => run?.gateStatus === 'FAIL';

  const revisions = observedRuns.map((run, index) => ({
    revision: String(run.repositoryHead),
    commit: String(run.repositoryHead),
    behaviorDigest: String(run.behaviorDigest),
    stateDigest: String(run.stateSignature || ''),
    findingDigest: behaviorDigest({
      findingCount: run.findingCount || 0,
      riskBand: run.riskBand || null,
      gateStatus: run.gateStatus || null
    }),
    bad: Boolean(isBad(run)),
    runId: String(run.runId || 'run:' + index),
    createdAt: run.createdAt || null
  }));

  const archaeology = buildBehavioralArchaeology(revisions);
  const history = gitHistory.map(normalizeGitRevision).filter((commit) => commit.revision);

  // A persisted run marked PASS is not necessarily the last known good
  // behavior: an intermediate revision may already reproduce the eventual
  // bad behavior while its release gate still passed. Keep the historical
  // window anchored to the nearest preceding non-bad behavior fingerprint.
  const firstBadIndex = observedRuns.findIndex((run) => Boolean(isBad(run)));
  let introductionWindow = archaeology.introductionWindow;
  if (firstBadIndex >= 0) {
    const firstBad = observedRuns[firstBadIndex];
    const firstBadBehaviorDigest = String(firstBad?.behaviorDigest || '');
    const lastKnownGood = observedRuns
      .slice(0, firstBadIndex)
      .filter((run) =>
        !isBad(run) &&
        String(run?.behaviorDigest || '') !== firstBadBehaviorDigest
      )
      .at(-1) || observedRuns[firstBadIndex - 1] || null;

    if (lastKnownGood?.repositoryHead) {
      introductionWindow = {
        lastKnownGood: String(lastKnownGood.repositoryHead),
        firstKnownBad: String(firstBad.repositoryHead)
      };
    }
  }
  const observedByCommit = history.map((commit) => {
    const matches = observedRuns.filter((run) => matchMemoryRunToCommit(run, commit));
    return {
      ...commit,
      observedRuns: matches.map((run) => String(run.runId || '')),
      behaviorObserved: matches.length > 0,
      behaviorDigests: [...new Set(matches.map((run) => String(run.behaviorDigest)))],
      badObserved: matches.some((run) => Boolean(isBad(run)))
    };
  });

  const knownBehaviorRevisions = observedByCommit.filter((commit) => commit.behaviorObserved);
  const unknownBehaviorRevisions = observedByCommit.filter((commit) => !commit.behaviorObserved);
  const firstBadRun = observedRuns.find((run) => Boolean(isBad(run))) || null;
  const correlatedBadCommit = firstBadRun
    ? history.find((commit) => matchMemoryRunToCommit(firstBadRun, commit)) || null
    : null;

  return {
    ...archaeology,
    introductionWindow,
    history: observedByCommit,
    knownBehaviorRevisions,
    unknownBehaviorRevisions,
    historicalCorrelation: correlatedBadCommit
      ? {
          revision: correlatedBadCommit.revision,
          runId: String(firstBadRun.runId || ''),
          basis: 'behavior observation persisted at a revision marked bad by the configured predicate',
          causal: false
        }
      : null,
    limitation: 'Git/history correlation and first-known-bad localization are not causal proof.'
  };
}


export function buildBehaviorTimelineFromScan(result = {}) {
  const events = [];
  let sequence = 0;

  for (const page of Array.isArray(result.pages) ? result.pages : []) {
    const persona = String(page.persona || 'unknown');
    for (const transition of Array.isArray(page.transitions) ? page.transitions : []) {
      const action = transition.action || {};
      events.push({
        id: 'scan-event:' + (++sequence),
        sequence,
        kind: 'interaction',
        actor: persona,
        source: 'browser',
        name: String(action.text || action.aria || action.kind || 'interaction'),
        beforeState: transition.before?.textHash ? 'browser:' + transition.before.textHash : null,
        afterState: transition.after?.textHash ? 'browser:' + transition.after.textHash : null,
        semantics: {
          routeBefore: transition.before?.url || null,
          routeAfter: transition.after?.url || null,
          status: transition.status || null,
          error: transition.error || null,
          actionKind: action.kind || null
        },
        evidenceRefs: Array.isArray(transition.evidenceRefs) ? transition.evidenceRefs : []
      });

      for (const network of Array.isArray(transition.network) ? transition.network : []) {
        events.push({
          id: 'scan-event:' + (++sequence),
          sequence,
          kind: Number(network.status) >= 400 || network.error ? 'network-failure' : 'network-response',
          actor: persona,
          source: 'network',
          name: String(network.method || 'GET') + ' ' + String(network.url || ''),
          beforeState: null,
          afterState: null,
          semantics: {
            url: network.url || null,
            method: network.method || null,
            status: network.status ?? null,
            error: network.error || null,
            resourceType: network.resourceType || null
          },
          evidenceRefs: Array.isArray(transition.evidenceRefs) ? transition.evidenceRefs : []
        });
      }

      events.push({
        id: 'scan-event:' + (++sequence),
        sequence,
        kind: 'state-transition',
        actor: persona,
        source: 'state',
        name: 'browser-state-transition',
        beforeState: transition.before?.textHash ? 'browser:' + transition.before.textHash : null,
        afterState: transition.after?.textHash ? 'browser:' + transition.after.textHash : null,
        semantics: {
          fromUrl: transition.before?.url || null,
          toUrl: transition.after?.url || null,
          beforeSemanticState: transition.before?.state || null,
          afterSemanticState: transition.after?.state || null
        },
        evidenceRefs: Array.isArray(transition.evidenceRefs) ? transition.evidenceRefs : []
      });
    }
  }

  return normalizeBehaviorTimeline(events);
}

export function deriveSequenceEdges(events = []) {
  const timeline = normalizeBehaviorTimeline(events);
  return timeline.slice(1).map((event, index) => ({
    from: timeline[index].id,
    to: event.id,
    relation: 'sequence',
    evidenceRefs: [...new Set([
      ...(timeline[index].evidenceRefs || []),
      ...(event.evidenceRefs || [])
    ])]
  }));
}
