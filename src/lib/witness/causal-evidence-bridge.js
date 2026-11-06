import {
  analyzeCounterfactual,
  behaviorDigest,
  normalizeBehaviorTimeline
} from './deep-behavioral.js';

export const CAUSAL_EVIDENCE_BRIDGE_SCHEMA = 'witness-causal-evidence-bridge.v1';

function unique(values) {
  return [...new Set((Array.isArray(values) ? values : []).map(String).filter(Boolean))];
}

function blocked(reason, extra = {}) {
  return {
    schema: CAUSAL_EVIDENCE_BRIDGE_SCHEMA,
    status: 'blocked',
    causal: false,
    causalClaim: 'historical-correlation-only',
    proofReadiness: {
      replayProvenReady: false,
      fullCausalProofReady: false
    },
    reason,
    ...extra
  };
}

function historyRecord(window, role) {
  return (Array.isArray(window?.records) ? window.records : [])
    .find((record) => record.role === role) || null;
}

function computedReplayDigest(events) {
  return Array.isArray(events)
    ? behaviorDigest(normalizeBehaviorTimeline(events))
    : null;
}

function independentReplayAlignment(replayEvidence, baselineDigest, counterfactualDigest) {
  if (!replayEvidence || typeof replayEvidence !== 'object') {
    return {
      provided: false,
      aligned: false,
      reason: 'INDEPENDENT_REPLAY_EVIDENCE_REQUIRED',
      evidenceRefs: []
    };
  }

  if (replayEvidence.status !== 'reproduced' || replayEvidence.independent !== true) {
    return {
      provided: true,
      aligned: false,
      reason: 'INDEPENDENT_REPLAY_NOT_REPRODUCED',
      evidenceRefs: []
    };
  }

  const replayBaselineDigest = replayEvidence.baselineEvents
    ? computedReplayDigest(replayEvidence.baselineEvents)
    : (typeof replayEvidence.baselineDigest === 'string' ? replayEvidence.baselineDigest : null);
  const replayCounterfactualDigest = replayEvidence.counterfactualEvents
    ? computedReplayDigest(replayEvidence.counterfactualEvents)
    : (typeof replayEvidence.counterfactualDigest === 'string' ? replayEvidence.counterfactualDigest : null);

  if (!replayBaselineDigest || !replayCounterfactualDigest) {
    return {
      provided: true,
      aligned: false,
      reason: 'INDEPENDENT_REPLAY_DIGESTS_MISSING',
      evidenceRefs: []
    };
  }

  if (replayBaselineDigest !== baselineDigest || replayCounterfactualDigest !== counterfactualDigest) {
    return {
      provided: true,
      aligned: false,
      reason: 'INDEPENDENT_REPLAY_DIGEST_MISMATCH',
      replayBaselineDigest,
      replayCounterfactualDigest,
      evidenceRefs: []
    };
  }

  const evidenceRefs = unique(replayEvidence.evidenceRefs);
  if (!evidenceRefs.length) {
    return {
      provided: true,
      aligned: false,
      reason: 'INDEPENDENT_REPLAY_EVIDENCE_MISSING',
      evidenceRefs: []
    };
  }

  return {
    provided: true,
    aligned: true,
    reason: null,
    replayBaselineDigest,
    replayCounterfactualDigest,
    evidenceRefs
  };
}

export function buildCausalEvidenceBridge({
  historicalWindow = null,
  counterfactualExecution = null,
  replayEvidence = null,
  invalidStateEvidence = null
} = {}) {
  if (!historicalWindow || historicalWindow.schema !== 'witness-historical-replay-window.v1') {
    return blocked('INVALID_HISTORICAL_WINDOW');
  }
  if (!counterfactualExecution ||
      counterfactualExecution.schema !== 'witness-counterfactual-execution.v1' ||
      counterfactualExecution.execution !== 'completed' ||
      counterfactualExecution.valid !== true) {
    return blocked('INVALID_COUNTERFACTUAL_EXECUTION');
  }

  const baselineEvents = normalizeBehaviorTimeline(counterfactualExecution.baselineEvents || []);
  const counterfactualEvents = normalizeBehaviorTimeline(counterfactualExecution.counterfactualEvents || []);
  if (!baselineEvents.length || !counterfactualEvents.length) {
    return blocked('COUNTERFACTUAL_TIMELINE_MISSING');
  }

  const baselineDigest = behaviorDigest(baselineEvents);
  const counterfactualDigest = behaviorDigest(counterfactualEvents);
  if (
    counterfactualExecution.baselineDigest !== baselineDigest ||
    counterfactualExecution.counterfactualDigest !== counterfactualDigest
  ) {
    return blocked('CURRENT_EXECUTION_DIGEST_MISMATCH', {
      expected: {
        baselineDigest,
        counterfactualDigest
      },
      actual: {
        baselineDigest: counterfactualExecution.baselineDigest || null,
        counterfactualDigest: counterfactualExecution.counterfactualDigest || null
      }
    });
  }

  const comparison = analyzeCounterfactual({
    baseline: baselineEvents,
    variant: counterfactualEvents,
    intervention: counterfactualExecution.intervention || null
  });

  const good = historyRecord(historicalWindow, 'last-known-good');
  const bad = historyRecord(historicalWindow, 'first-known-bad');
  if (!good || !bad) {
    return blocked('HISTORICAL_WINDOW_ANCHORS_MISSING');
  }

  const historicalTransitionObserved = historicalWindow.transition?.changed === true
    && historicalWindow.transition?.evidenceSufficient === true
    && good.evidenceRefs?.length > 0
    && bad.evidenceRefs?.length > 0
    && Boolean(good.observedBehaviorDigest)
    && Boolean(bad.observedBehaviorDigest);

  const baselineMatchesHistoricalGood =
    good.observedBehaviorDigest === baselineDigest;
  const counterfactualMatchesHistoricalBad =
    bad.observedBehaviorDigest === counterfactualDigest;

  const historicalAlignment = {
    transitionObserved: historicalTransitionObserved,
    baselineMatchesHistoricalGood,
    counterfactualMatchesHistoricalBad,
    aligned: historicalTransitionObserved
      && baselineMatchesHistoricalGood
      && counterfactualMatchesHistoricalBad,
    historicalPlanId: historicalWindow.planId || null,
    goodRevision: good.revision,
    badRevision: bad.revision
  };

  const boundedSafeIntervention =
    counterfactualExecution.intervention?.bounded === true &&
    counterfactualExecution.intervention?.safe === true &&
    counterfactualExecution.intervention?.production !== true;

  const replay = independentReplayAlignment(
    replayEvidence,
    baselineDigest,
    counterfactualDigest
  );

  const invalidStateEvidencePresent = Boolean(
    invalidStateEvidence &&
    typeof invalidStateEvidence === 'object' &&
    invalidStateEvidence.status === 'reached' &&
    invalidStateEvidence.invariantId &&
    invalidStateEvidence.stateDigest &&
    unique(invalidStateEvidence.evidenceRefs).length
  );

  const replayProvenReady = Boolean(
    comparison.changedOutcome &&
    comparison.causalSupport &&
    boundedSafeIntervention &&
    historicalAlignment.aligned &&
    replay.aligned
  );

  const fullCausalProofReady = Boolean(
    replayProvenReady &&
    invalidStateEvidencePresent &&
    replayEvidence?.minimizedInvalid === true
  );

  let status = 'alignment-insufficient';
  if (fullCausalProofReady) {
    status = 'full-proof-inputs-aligned';
  } else if (replayProvenReady) {
    status = 'replay-proof-inputs-aligned';
  } else if (historicalAlignment.aligned) {
    status = replay.aligned
      ? 'historical-and-counterfactual-aligned'
      : 'awaiting-independent-replay';
  } else if (
    historicalTransitionObserved ||
    baselineMatchesHistoricalGood ||
    counterfactualMatchesHistoricalBad
  ) {
    status = 'alignment-mismatch';
  }

  const evidenceRefs = unique([
    ...(counterfactualExecution.executorEvidenceRefs || []),
    ...(historicalWindow.evidenceRefs || []),
    ...(good.evidenceRefs || []),
    ...(bad.evidenceRefs || []),
    ...(replay.evidenceRefs || []),
    ...(invalidStateEvidence?.evidenceRefs || [])
  ]);

  const proofReadiness = {
    interventionSupported: comparison.causalSupport === true && comparison.changedOutcome === true,
    historicalAligned: historicalAlignment.aligned,
    independentReplayAligned: replay.aligned,
    invalidStateEvidencePresent,
    boundedSafeIntervention,
    replayProvenReady,
    fullCausalProofReady
  };

  const fingerprint = behaviorDigest({
    schema: CAUSAL_EVIDENCE_BRIDGE_SCHEMA,
    status,
    baselineDigest,
    counterfactualDigest,
    historicalAlignment,
    replay: {
      aligned: replay.aligned,
      replayBaselineDigest: replay.replayBaselineDigest || null,
      replayCounterfactualDigest: replay.replayCounterfactualDigest || null
    },
    invalidStateEvidencePresent,
    minimizedInvalid: replayEvidence?.minimizedInvalid === true
  });

  return {
    schema: CAUSAL_EVIDENCE_BRIDGE_SCHEMA,
    status,
    causal: false,
    causalClaim: 'historical-correlation-only',
    baselineDigest,
    counterfactualDigest,
    divergence: comparison.divergence,
    comparison: {
      changedOutcome: comparison.changedOutcome,
      causalSupport: comparison.causalSupport,
      evidenceLevel: comparison.evidenceLevel
    },
    historicalAlignment,
    independentReplay: replay,
    invalidStateEvidence: invalidStateEvidence
      ? {
          status: String(invalidStateEvidence.status || ''),
          invariantId: String(invalidStateEvidence.invariantId || ''),
          stateDigest: String(invalidStateEvidence.stateDigest || ''),
          evidenceRefs: unique(invalidStateEvidence.evidenceRefs)
        }
      : null,
    proofReadiness,
    recommendedNextProofLevel: fullCausalProofReady
      ? 'full-causal-proof-ready'
      : replayProvenReady
        ? 'replay-proven-ready'
        : 'intervention-supported-only',
    evidenceRefs,
    fingerprint,
    limitation: 'This bridge only aligns independent evidence needed by the existing causal proof builder. It never upgrades the causal claim itself; commit causality remains unproven until the downstream proof contract is independently satisfied and verified.'
  };
}
