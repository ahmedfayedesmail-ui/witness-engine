import { behaviorDigest } from './deep-behavioral.js';
import { runHistoricalReplayPipeline } from './historical-replay-pipeline.js';

export const HISTORICAL_REPLAY_WINDOW_SCHEMA = 'witness-historical-replay-window.v1';

const WINDOW_STATUS = Object.freeze({
  OBSERVED: 'historical-transition-observed',
  LOCALIZED: 'historical-transition-localized',
  NO_TRANSITION: 'no-historical-transition-observed',
  INSUFFICIENT: 'insufficient-evidence'
});

function boundedInteger(value, fallback, { min = 0, max = 100 } = {}) {
  if (!Number.isFinite(Number(value))) return fallback;
  return Math.max(min, Math.min(max, Math.floor(Number(value))));
}

function unique(values) {
  return [...new Set((Array.isArray(values) ? values : []).map(String).filter(Boolean))];
}

function blocked(reason, extra = {}) {
  return {
    schema: HISTORICAL_REPLAY_WINDOW_SCHEMA,
    status: 'blocked',
    execution: 'not-run',
    safety: 'fail-closed',
    causal: false,
    causalClaim: 'historical-correlation-only',
    reason,
    ...extra
  };
}

function candidateAnchor(plan, role) {
  return (Array.isArray(plan?.candidates) ? plan.candidates : [])
    .find((candidate) => candidate.role === role) || null;
}

function candidateIsWindowMember(candidate) {
  return ['last-known-good', 'first-known-bad', 'between-known-window'].includes(candidate.role);
}

function candidateSortByHistory(a, b) {
  return Number(b.historyIndex) - Number(a.historyIndex);
}

function windowCandidateSort(a, b, goodIndex, badIndex) {
  const aBadDistance = Math.abs(Number(a.historyIndex) - badIndex);
  const bBadDistance = Math.abs(Number(b.historyIndex) - badIndex);
  if (aBadDistance !== bBadDistance) return aBadDistance - bBadDistance;

  const aGoodDistance = Math.abs(Number(a.historyIndex) - goodIndex);
  const bGoodDistance = Math.abs(Number(b.historyIndex) - goodIndex);
  if (aGoodDistance !== bGoodDistance) return aGoodDistance - bGoodDistance;

  return candidateSortByHistory(a, b);
}

function observedStateDigest(execution) {
  const observation = execution?.executionResult?.observation || execution?.observation;
  if (!observation || typeof observation !== 'object') return null;
  for (const key of ['stateDigest', 'terminalStateDigest']) {
    if (typeof observation[key] === 'string' && observation[key].trim()) {
      return observation[key].trim();
    }
  }
  return null;
}

function isKnownGoodReproduction(result) {
  return result?.comparison?.status === 'reproduced-known-behavior';
}

function isKnownBadReproduction(result) {
  return result?.comparison?.status === 'reproduced-known-bad-behavior';
}

function replayRecord(candidate, pipeline) {
  return {
    replayId: candidate.replayId,
    revision: candidate.revision,
    sha: candidate.sha,
    historyIndex: candidate.historyIndex,
    role: candidate.role,
    message: candidate.message,
    timestamp: candidate.timestamp,
    execution: pipeline.execution,
    pipelineStatus: pipeline.status,
    comparisonStatus: pipeline.comparison?.status || null,
    observedBehaviorDigest: pipeline.comparison?.observedBehaviorDigest || null,
    observedStateDigest: observedStateDigest(pipeline),
    evidenceRefs: unique(pipeline.evidenceRefs),
    causal: false,
    causalClaim: 'historical-correlation-only'
  };
}

function transitionFromEndpoints(good, bad) {
  const goodBehavior = good?.observedBehaviorDigest || null;
  const badBehavior = bad?.observedBehaviorDigest || null;
  const goodState = good?.observedStateDigest || null;
  const badState = bad?.observedStateDigest || null;

  const behaviorChanged = Boolean(goodBehavior && badBehavior && goodBehavior !== badBehavior);
  const stateChanged = Boolean(goodState && badState && goodState !== badState);

  return {
    behaviorChanged,
    stateChanged,
    changed: behaviorChanged || stateChanged,
    basis: [
      ...(behaviorChanged ? ['behavior-digest'] : []),
      ...(stateChanged ? ['state-digest'] : [])
    ],
    evidenceSufficient: Boolean(
      good?.evidenceRefs?.length &&
      bad?.evidenceRefs?.length &&
      (goodBehavior || goodState) &&
      (badBehavior || badState)
    )
  };
}

export function planHistoricalReplayWindow({
  archaeology = null,
  plan = null,
  maxWindowReplays = 8
} = {}) {
  const replayBound = boundedInteger(maxWindowReplays, 8, { min: 2, max: 100 });

  if (!archaeology || archaeology.schema !== 'witness-behavior-archaeology.v1') {
    return blocked('INVALID_ARCHAEOLOGY_INPUT', {
      limits: { maxWindowReplays: replayBound },
      candidates: []
    });
  }

  if (!plan || plan.schema !== 'witness-historical-replay-plan.v1') {
    return blocked('INVALID_REPLAY_PLAN', {
      limits: { maxWindowReplays: replayBound },
      candidates: []
    });
  }

  if (plan.execution !== 'not-run' || plan.safety !== 'fail-closed') {
    return blocked('PLAN_NOT_EXECUTABLE', {
      limits: { maxWindowReplays: replayBound },
      candidates: []
    });
  }

  const good = candidateAnchor(plan, 'last-known-good');
  const bad = candidateAnchor(plan, 'first-known-bad');

  if (!good || !bad) {
    return blocked('PLAN_MISSING_WINDOW_ANCHORS', {
      limits: { maxWindowReplays: replayBound },
      requiredAnchors: ['last-known-good', 'first-known-bad'],
      candidates: []
    });
  }

  const goodIndex = Number(good.historyIndex);
  const badIndex = Number(bad.historyIndex);
  if (!Number.isInteger(goodIndex) || !Number.isInteger(badIndex) || goodIndex <= badIndex) {
    return blocked('INVALID_HISTORICAL_ORDER', {
      limits: { maxWindowReplays: replayBound },
      anchors: {
        lastKnownGood: good.revision,
        firstKnownBad: bad.revision,
        lastKnownGoodHistoryIndex: good.historyIndex,
        firstKnownBadHistoryIndex: bad.historyIndex
      },
      candidates: []
    });
  }

  const interior = (Array.isArray(plan.candidates) ? plan.candidates : [])
    .filter((candidate) =>
      candidateIsWindowMember(candidate) &&
      candidate.role === 'between-known-window' &&
      Number(candidate.historyIndex) < goodIndex &&
      Number(candidate.historyIndex) > badIndex
    )
    .sort((a, b) => windowCandidateSort(a, b, goodIndex, badIndex));

  const available = [good, bad, ...interior];
  const budgetExhausted = available.length > replayBound;
  const selectedInterior = interior.slice(0, Math.max(0, replayBound - 2));
  const selected = [good, ...selectedInterior, bad].sort(candidateSortByHistory);

  const selectedIds = unique(selected.map((candidate) => candidate.replayId));
  const windowPlan = {
    schema: HISTORICAL_REPLAY_WINDOW_SCHEMA,
    status: 'planned',
    execution: 'not-run',
    safety: 'fail-closed',
    causal: false,
    causalClaim: 'historical-correlation-only',
    direction: 'older-to-newer',
    limits: {
      maxWindowReplays: replayBound
    },
    anchors: {
      lastKnownGood: {
        replayId: good.replayId,
        revision: good.revision,
        historyIndex: good.historyIndex
      },
      firstKnownBad: {
        replayId: bad.replayId,
        revision: bad.revision,
        historyIndex: bad.historyIndex
      }
    },
    candidateReplayIds: selectedIds,
    candidates: selected.map((candidate) => ({
      replayId: candidate.replayId,
      revision: candidate.revision,
      sha: candidate.sha,
      historyIndex: candidate.historyIndex,
      role: candidate.role,
      execution: 'not-run',
      causalClaim: 'historical-correlation-only'
    })),
    summary: {
      anchors: 2,
      interiorEligible: interior.length,
      planned: selected.length,
      budgetExhausted,
      exhaustiveWithinBounds: !budgetExhausted &&
        Boolean(plan.summary?.exhaustiveWithinBounds)
    },
    planId: 'hist-window:' + behaviorDigest({
      schema: HISTORICAL_REPLAY_WINDOW_SCHEMA,
      anchors: {
        lastKnownGood: good.revision,
        firstKnownBad: bad.revision
      },
      candidateReplayIds: selectedIds,
      maxWindowReplays: replayBound
    }).slice(0, 24),
    limitation: 'A historical replay window compares a bounded older-to-newer sequence. It can show historical reproduction and a behavior transition, but it does not establish that a commit caused the behavior.'
  };

  return windowPlan;
}

export async function runHistoricalReplayWindow({
  archaeology = null,
  plan = null,
  replayIds = null,
  repo = null,
  execute = null,
  maxWindowReplays = 8
} = {}) {
  const windowPlan = planHistoricalReplayWindow({
    archaeology,
    plan,
    maxWindowReplays
  });

  if (windowPlan.status !== 'planned') return windowPlan;

  const selectedIds = replayIds == null
    ? windowPlan.candidateReplayIds
    : unique(replayIds);

  const expectedIds = new Set(windowPlan.candidateReplayIds);
  if (!selectedIds.every((id) => expectedIds.has(id))) {
    return blocked('REPLAY_ID_OUTSIDE_WINDOW', {
      planId: windowPlan.planId,
      candidateReplayIds: windowPlan.candidateReplayIds,
      requestedReplayIds: selectedIds
    });
  }

  const selectedIdSet = new Set(selectedIds);
  const selectedCandidates = windowPlan.candidates
    .filter((candidate) => selectedIdSet.has(candidate.replayId))
    .map((candidate) =>
      (Array.isArray(plan.candidates) ? plan.candidates : [])
        .find((source) => source.replayId === candidate.replayId)
    )
    .filter(Boolean);

  if (selectedCandidates.length !== selectedIds.length) {
    return blocked('WINDOW_CANDIDATE_RESOLUTION_FAILED', {
      planId: windowPlan.planId
    });
  }

  if (!selectedIds.includes(windowPlan.anchors.lastKnownGood.replayId)
      || !selectedIds.includes(windowPlan.anchors.firstKnownBad.replayId)) {
    return blocked('WINDOW_REQUIRES_BOTH_ANCHORS', {
      planId: windowPlan.planId,
      requiredAnchors: [
        windowPlan.anchors.lastKnownGood.replayId,
        windowPlan.anchors.firstKnownBad.replayId
      ],
      requestedReplayIds: selectedIds
    });
  }

  const orderedCandidates = selectedCandidates.sort(candidateSortByHistory);
  const pipelineResults = [];

  for (const candidate of orderedCandidates) {
    const result = await runHistoricalReplayPipeline({
      archaeology,
      plan,
      replayId: candidate.replayId,
      repo,
      execute
    });
    pipelineResults.push(result);
  }

  const records = pipelineResults.map((result, index) =>
    replayRecord(orderedCandidates[index], result)
  );

  const goodRecord = records.find(
    (record) => record.replayId === windowPlan.anchors.lastKnownGood.replayId
  ) || null;
  const badRecord = records.find(
    (record) => record.replayId === windowPlan.anchors.firstKnownBad.replayId
  ) || null;

  const betweenRecords = records
    .filter((record) => record.role === 'between-known-window')
    .sort(candidateSortByHistory);

  const repeatedBad = betweenRecords.filter((record) => record.comparisonStatus === 'reproduced-known-bad-behavior');
  const transition = transitionFromEndpoints(goodRecord, badRecord);

  let status = WINDOW_STATUS.INSUFFICIENT;
  let localization = null;

  if (transition.evidenceSufficient && transition.changed) {
    status = WINDOW_STATUS.OBSERVED;
    if (repeatedBad.length) {
      const earliestReproducedBad = [...repeatedBad]
        .sort(candidateSortByHistory)[0];
      localization = {
        status: 'localized-known-bad-reproduction',
        replayId: earliestReproducedBad.replayId,
        revision: earliestReproducedBad.revision,
        historyIndex: earliestReproducedBad.historyIndex,
        causal: false,
        causalClaim: 'historical-correlation-only'
      };
      status = WINDOW_STATUS.LOCALIZED;
    } else if (betweenRecords.length === 0) {
      localization = {
        status: 'boundary-only',
        causal: false,
        causalClaim: 'historical-correlation-only'
      };
    } else {
      localization = {
        status: 'not-localized-within-observed-candidates',
        causal: false,
        causalClaim: 'historical-correlation-only'
      };
    }
  } else if (transition.evidenceSufficient && !transition.changed) {
    status = WINDOW_STATUS.NO_TRANSITION;
    localization = {
      status: 'no-endpoint-transition',
      causal: false,
      causalClaim: 'historical-correlation-only'
    };
  }

  const completeExecution = records.every((record) =>
    record.execution === 'completed' &&
    record.pipelineStatus !== 'blocked' &&
    record.pipelineStatus !== 'failed' &&
    Boolean(record.evidenceRefs.length)
  );

  const planWindowHasAllCandidates = windowPlan.summary.interiorEligible <= Math.max(0, windowPlan.limits.maxWindowReplays - 2);
  const exhaustiveWithinBounds = Boolean(
    windowPlan.summary.exhaustiveWithinBounds &&
    planWindowHasAllCandidates &&
    completeExecution
  );

  const evidenceRefs = unique(records.flatMap((record) => record.evidenceRefs));
  const fingerprint = behaviorDigest({
    schema: HISTORICAL_REPLAY_WINDOW_SCHEMA,
    planId: windowPlan.planId,
    status,
    records: records.map((record) => ({
      replayId: record.replayId,
      revision: record.revision,
      role: record.role,
      execution: record.execution,
      comparisonStatus: record.comparisonStatus,
      observedBehaviorDigest: record.observedBehaviorDigest,
      observedStateDigest: record.observedStateDigest
    })),
    transition,
    localization
  });

  return {
    schema: HISTORICAL_REPLAY_WINDOW_SCHEMA,
    status,
    execution: completeExecution ? 'completed' : 'partial',
    safety: 'fail-closed',
    causal: false,
    causalClaim: 'historical-correlation-only',
    direction: 'older-to-newer',
    planId: windowPlan.planId,
    anchors: windowPlan.anchors,
    records,
    transition: {
      ...transition,
      localization
    },
    summary: {
      planned: windowPlan.candidates.length,
      executed: records.length,
      completed: records.filter((record) => record.execution === 'completed').length,
      evidenceBacked: records.filter((record) => record.evidenceRefs.length > 0).length,
      budgetExhausted: windowPlan.summary.budgetExhausted,
      exhaustiveWithinBounds
    },
    evidenceRefs,
    fingerprint,
    limitation: 'Historical replay window evidence supports historical reproduction and transition localization only. It does not establish commit causality or independently promote the causal-proof ladder.'
  };
}
