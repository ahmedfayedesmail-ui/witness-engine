import { behaviorDigest } from './deep-behavioral.js';

export const HISTORICAL_REPLAY_PLAN_SCHEMA = 'witness-historical-replay-plan.v1';

function boundedInteger(value, fallback, { min = 0, max = 500 } = {}) {
  if (!Number.isFinite(Number(value))) return fallback;
  return Math.max(min, Math.min(max, Math.floor(Number(value))));
}

function normalizeHistoryRevision(commit = {}, index = 0) {
  const revision = String(commit.revision || commit.sha || '').trim();
  return {
    historyIndex: index,
    revision,
    sha: String(commit.sha || revision || ''),
    timestamp: commit.timestamp || commit.date || null,
    message: commit.message || commit.subject || null,
    behaviorObserved: Boolean(commit.behaviorObserved),
    behaviorDigests: Array.isArray(commit.behaviorDigests)
      ? [...new Set(commit.behaviorDigests.map(String))].sort()
      : [],
    observedRuns: Array.isArray(commit.observedRuns)
      ? [...new Set(commit.observedRuns.map(String))].sort()
      : [],
    badObserved: Boolean(commit.badObserved)
  };
}

function unique(values) {
  return [...new Set(values.filter(Boolean).map(String))];
}

function anchorIndex(history, revision) {
  const target = String(revision || '');
  if (!target) return -1;
  return history.findIndex((commit) =>
    commit.revision === target ||
    commit.sha === target ||
    commit.sha.startsWith(target) ||
    target.startsWith(commit.sha)
  );
}

function candidatePosition(index, goodIndex, badIndex) {
  if (index === goodIndex) return 'last-known-good';
  if (index === badIndex) return 'first-known-bad';
  if (goodIndex >= 0 && badIndex >= 0) {
    const low = Math.min(goodIndex, badIndex);
    const high = Math.max(goodIndex, badIndex);
    if (index > low && index < high) return 'between-known-window';
  }
  if (badIndex >= 0 && index < badIndex) return 'newer-than-first-known-bad';
  if (badIndex >= 0 && index > badIndex) return 'older-than-first-known-bad';
  return 'bounded-neighbor';
}

function distanceToNearestAnchor(index, anchors) {
  const distances = anchors.filter((anchor) => anchor >= 0).map((anchor) => Math.abs(index - anchor));
  return distances.length ? Math.min(...distances) : null;
}

function statusFor(commit) {
  if (commit.badObserved) return 'known-bad';
  if (commit.behaviorObserved) return 'observed';
  return 'unknown';
}

function buildCandidate(commit, { goodIndex, badIndex, anchors }) {
  const distance = distanceToNearestAnchor(commit.historyIndex, anchors);
  return {
    replayId: 'hist:' + behaviorDigest({
      revision: commit.revision,
      distance,
      role: candidatePosition(commit.historyIndex, goodIndex, badIndex)
    }).slice(0, 20),
    revision: commit.revision,
    sha: commit.sha || commit.revision,
    historyIndex: commit.historyIndex,
    distanceFromAnchor: distance,
    role: candidatePosition(commit.historyIndex, goodIndex, badIndex),
    observation: statusFor(commit),
    behaviorObserved: commit.behaviorObserved,
    behaviorDigests: [...commit.behaviorDigests],
    observedRuns: [...commit.observedRuns],
    badObserved: commit.badObserved,
    timestamp: commit.timestamp,
    message: commit.message,
    execution: 'not-run',
    causalClaim: 'historical-correlation-only'
  };
}

export function planHistoricalReplay({
  archaeology = null,
  maxReplays = 8,
  maxHistoryDistance = 3
} = {}) {
  const replayBound = boundedInteger(maxReplays, 8, { min: 0, max: 100 });
  const distanceBound = boundedInteger(maxHistoryDistance, 3, { min: 0, max: 100 });

  const blockedBase = {
    schema: HISTORICAL_REPLAY_PLAN_SCHEMA,
    execution: 'not-run',
    safety: 'fail-closed',
    causal: false,
    causalClaim: 'historical-correlation-only',
    limits: {
      maxReplays: replayBound,
      maxHistoryDistance: distanceBound
    }
  };

  if (!archaeology || archaeology.schema !== 'witness-behavior-archaeology.v1') {
    return {
      ...blockedBase,
      status: 'blocked',
      reason: 'INVALID_ARCHAEOLOGY_INPUT',
      candidates: [],
      summary: {
        planned: 0,
        eligible: 0,
        budgetExhausted: false,
        exhaustiveWithinBounds: false,
        behavioralObservationRequired: true
      }
    };
  }

  const history = (Array.isArray(archaeology.history) ? archaeology.history : [])
    .map(normalizeHistoryRevision)
    .filter((commit) => commit.revision);

  const goodRevision = archaeology.introductionWindow?.lastKnownGood || null;
  const badRevision = archaeology.introductionWindow?.firstKnownBad || archaeology.firstKnownBadRevision || null;
  const goodIndex = anchorIndex(history, goodRevision);
  const badIndex = anchorIndex(history, badRevision);
  const anchors = unique([goodRevision, badRevision]);
  const anchorIndexes = [goodIndex, badIndex].filter((index) => index >= 0);

  if (!anchorIndexes.length || !history.some((commit) => commit.behaviorObserved)) {
    return {
      ...blockedBase,
      status: 'blocked',
      reason: 'NO_BEHAVIORAL_OBSERVATION',
      anchors: {
        lastKnownGood: goodRevision,
        firstKnownBad: badRevision,
        resolvedHistoryIndexes: anchorIndexes
      },
      candidates: [],
      summary: {
        planned: 0,
        eligible: 0,
        budgetExhausted: false,
        exhaustiveWithinBounds: false,
        behavioralObservationRequired: true
      }
    };
  }

  const eligible = history
    .filter((commit) => distanceToNearestAnchor(commit.historyIndex, anchorIndexes) <= distanceBound)
    .sort((a, b) => {
      const aDistance = distanceToNearestAnchor(a.historyIndex, anchorIndexes);
      const bDistance = distanceToNearestAnchor(b.historyIndex, anchorIndexes);
      if (aDistance !== bDistance) return aDistance - bDistance;

      const aPriority = a.historyIndex === goodIndex || a.historyIndex === badIndex ? 0 : 1;
      const bPriority = b.historyIndex === goodIndex || b.historyIndex === badIndex ? 0 : 1;
      if (aPriority !== bPriority) return aPriority - bPriority;
      return a.historyIndex - b.historyIndex;
    });

  const ordered = [];
  const seen = new Set();
  for (const commit of eligible) {
    const candidate = buildCandidate(commit, { goodIndex, badIndex, anchors: anchorIndexes });
    if (seen.has(candidate.revision)) continue;
    seen.add(candidate.revision);
    ordered.push(candidate);
  }

  const candidates = ordered.slice(0, replayBound);
  const budgetExhausted = ordered.length > replayBound;

  return {
    ...blockedBase,
    status: 'planned',
    anchors: {
      lastKnownGood: goodRevision,
      firstKnownBad: badRevision,
      resolvedHistoryIndexes: {
        lastKnownGood: goodIndex,
        firstKnownBad: badIndex
      }
    },
    historyDirection: 'newest-first',
    candidates,
    summary: {
      planned: candidates.length,
      eligible: ordered.length,
      budgetExhausted,
      exhaustiveWithinBounds: !budgetExhausted,
      behavioralObservationRequired: true
    },
    planId: 'hist-plan:' + behaviorDigest({
      schema: HISTORICAL_REPLAY_PLAN_SCHEMA,
      anchors: { goodRevision, badRevision },
      limits: { replayBound, distanceBound },
      candidates
    }).slice(0, 24),
    limitation: 'A replay plan localizes bounded historical candidates. It does not execute replays and does not establish commit causality.'
  };
}
