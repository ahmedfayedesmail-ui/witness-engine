import { behaviorDigest, normalizeBehaviorTimeline } from './deep-behavioral.js';

export const HISTORICAL_REPLAY_COMPARISON_SCHEMA = 'witness-historical-replay-comparison.v1';

function unique(values) {
  return [...new Set((Array.isArray(values) ? values : []).map(String).filter(Boolean))];
}

function observedDigest(execution) {
  if (execution?.observation && typeof execution.observation.behaviorDigest === 'string') {
    return execution.observation.behaviorDigest;
  }
  if (Array.isArray(execution?.observation?.behaviorEvents)) {
    return behaviorDigest(normalizeBehaviorTimeline(execution.observation.behaviorEvents));
  }
  if (Array.isArray(execution?.observation?.events)) {
    return behaviorDigest(normalizeBehaviorTimeline(execution.observation.events));
  }
  return null;
}

export function compareHistoricalReplay({
  archaeology = null,
  execution = null,
  replayId = null
} = {}) {
  const base = {
    schema: HISTORICAL_REPLAY_COMPARISON_SCHEMA,
    causal: false,
    causalClaim: 'historical-correlation-only'
  };

  if (!archaeology || archaeology.schema !== 'witness-behavior-archaeology.v1') {
    return { ...base, status: 'blocked', reason: 'INVALID_ARCHAEOLOGY_INPUT' };
  }
  if (!execution || execution.schema !== 'witness-historical-replay-execution.v1') {
    return { ...base, status: 'blocked', reason: 'INVALID_EXECUTION_INPUT' };
  }
  if (execution.execution !== 'completed' || execution.valid !== true) {
    return { ...base, status: 'blocked', reason: 'EXECUTION_NOT_COMPLETED' };
  }

  const candidate = (archaeology.history || [])
    .find((commit) => {
      const revision = String(commit.revision || commit.sha || '');
      return replayId
        ? String(execution.replayId || '') === replayId && (
            revision === String(execution.requestedRevision || '') ||
            revision === String(execution.resolvedRevision || '')
          )
        : (
            revision === String(execution.requestedRevision || '') ||
            revision === String(execution.resolvedRevision || '')
          );
    }) || null;

  if (!candidate) {
    return {
      ...base,
      status: 'blocked',
      reason: 'HISTORY_CANDIDATE_NOT_FOUND',
      requestedRevision: execution.requestedRevision || null,
      resolvedRevision: execution.resolvedRevision || null
    };
  }

  const refs = unique(execution.evidenceRefs);
  const digest = observedDigest(execution);
  const expectedDigests = unique(candidate.behaviorDigests);
  const digestMatchesKnown = Boolean(digest && expectedDigests.includes(digest));
  const knownBad = Boolean(candidate.badObserved);
  let status = 'insufficient-evidence';
  if (digest && refs.length && digestMatchesKnown) {
    status = knownBad ? 'reproduced-known-bad-behavior' : 'reproduced-known-behavior';
  } else if (digest && refs.length && expectedDigests.length) {
    status = 'not-reproduced';
  }

  return {
    ...base,
    status,
    execution: 'completed',
    revision: String(execution.resolvedRevision || execution.requestedRevision || candidate.revision),
    replayId: execution.replayId || replayId || null,
    observedBehaviorDigest: digest,
    expectedBehaviorDigests: expectedDigests,
    digestMatchedKnownBehavior: digestMatchesKnown,
    knownBadBehavior: knownBad,
    evidenceRefs: refs,
    behaviorObservationRequired: true,
    limitation: 'Historical replay comparison classifies observed behavior against persisted fingerprints. It does not establish that a commit caused the behavior.'
  };
}
