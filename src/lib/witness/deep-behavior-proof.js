import {
  analyzeCounterfactual,
  behaviorDigest,
  findFirstDivergence,
  findReachableInvalidStates,
  minimizePath,
  normalizeBehaviorTimeline
} from './deep-behavioral.js';

const PROOF_SCHEMA = 'witness-causal-proof.v1';

function digest(value) {
  return behaviorDigest(value);
}

function requireArray(value) {
  return Array.isArray(value) ? value : [];
}

function unique(values) {
  return [...new Set(requireArray(values).map(String))];
}

function replayDigest(events) {
  return digest(normalizeBehaviorTimeline(events));
}

/**
 * Build an auditable causal proof object from previously produced evidence.
 *
 * IMPORTANT: this function never upgrades an intervention-supported result on its
 * own. Full causal proof requires an independent replay record whose baseline,
 * counterfactual, and minimized traces all match the supplied traces.
 */
function counterfactualPathBoundToEvents(pathEvents, counterfactualEvents) {
  const pathIds = requireArray(pathEvents).map((event) => String(event?.eventId || event?.id || ''));
  const counterfactualIds = normalizeBehaviorTimeline(counterfactualEvents).map((event) => event.id);
  return pathIds.length > 0
    && pathIds.every((eventId, index) => eventId === counterfactualIds[index]);
}

function minimizedPathBoundToEvents(minimizedEvents, counterfactualEvents) {
  const minimizedIds = requireArray(minimizedEvents).map((event) => String(event?.id || event));
  const counterfactualIds = new Set(normalizeBehaviorTimeline(counterfactualEvents).map((event) => event.id));
  return minimizedIds.length > 0 && minimizedIds.every((eventId) => counterfactualIds.has(eventId));
}

function stateMatchesForbiddenInvariant(state, invariant) {
  if (!invariant || invariant.type !== 'forbidden-state' || !state || typeof state !== 'object') {
    return false;
  }
  const get = (object, path) => {
    let current = object;
    for (const part of String(path || '').split('.').filter(Boolean)) {
      if (current == null || typeof current !== 'object' || !(part in current)) {
        return { found: false, value: undefined };
      }
      current = current[part];
    }
    return { found: true, value: current };
  };
  const equal = (left, right) => {
    if (left === null || typeof left !== 'object' || right === null || typeof right !== 'object') {
      return left === right;
    }
    return digest(left) === digest(right);
  };
  return Object.entries(invariant.forbiddenState || {}).every(([path, expected]) => {
    const actual = get(state, path);
    return actual.found && equal(actual.value, expected);
  });
}

function evidenceRefsForCandidate(candidates, candidate) {
  if (!candidate) return [];
  return unique([
    ...(candidate.evidenceRefs || []),
    ...(candidate.path?.events || []).flatMap((event) => event.evidenceRefs || [])
  ]);
}

export function buildDeepBehaviorProof({
  baseline = [],
  counterfactual = [],
  intervention = null,
  invariant = null,
  reachability = null,
  minimizedPath = null,
  replayEvidence = null
} = {}) {
  const comparison = analyzeCounterfactual({ baseline, variant: counterfactual, intervention });
  const divergence = comparison.divergence || findFirstDivergence(baseline, counterfactual);
  const invalidCandidates = requireArray(reachability?.reachableInvalidStates);

  const baselineReplay = replayEvidence?.baselineEvents || [];
  const counterfactualReplay = replayEvidence?.counterfactualEvents || [];
  const minimizedReplay = replayEvidence?.minimizedEvents || [];

  const replayMatches = replayEvidence?.status === 'reproduced'
    && replayEvidence?.independent === true
    && replayDigest(baselineReplay) === comparison.baselineDigest
    && replayDigest(counterfactualReplay) === comparison.counterfactualDigest
    && minimizedPath
    && replayDigest(minimizedReplay) === replayDigest(minimizedPath.events || [])
    && Boolean(replayEvidence?.minimizedInvalid)
    && (replayEvidence?.invariantId == null || String(replayEvidence.invariantId) === String(invariant?.id || ''));

  const proofCandidate = invalidCandidates.find((candidate) =>
    !invariant || String(candidate.invariantId) === String(invariant.id)
  ) || null;
  const hasReachabilityProof = Boolean(proofCandidate);

  const evidenceRefs = unique([
    ...baseline.flatMap((event) => event.evidenceRefs || []),
    ...counterfactual.flatMap((event) => event.evidenceRefs || []),
    ...invalidCandidates.flatMap((candidate) => candidate.evidenceRefs || []),
    ...(replayEvidence?.evidenceRefs || [])
  ]);

  const fullProof = Boolean(
    comparison.changedOutcome
    && comparison.causalSupport
    && divergence
    && hasReachabilityProof
    && minimizedPath?.events?.length
    && replayMatches
    && evidenceRefs.length
    && evidenceRefsForCandidate(invalidCandidates, proofCandidate).length
    && String(replayEvidence?.invariantId || '') === String(invariant?.id || '')
    && counterfactualPathBoundToEvents(proofCandidate?.path?.events || [], normalizeBehaviorTimeline(counterfactual))
    && minimizedPathBoundToEvents(minimizedPath?.events || [], normalizeBehaviorTimeline(counterfactual))
    && intervention?.bounded
    && intervention?.safe === true
  );

  const claim = {
    level: fullProof ? 'full-causal-proof' : (replayMatches ? 'replay-proven' : comparison.evidenceLevel),
    rank: fullProof ? 5 : (replayMatches ? 4 : comparison.evidenceLevel === 'intervention-supported' ? 3 : 1),
    canUseWordCause: fullProof || replayMatches,
    limitations: fullProof
      ? []
      : ['complete causal proof conditions were not all satisfied']
  };

  const proofBody = {
    schema: PROOF_SCHEMA,
    claim,
    baselineDigest: comparison.baselineDigest,
    counterfactualDigest: comparison.counterfactualDigest,
    baselineEventIds: normalizeBehaviorTimeline(baseline).map((event) => event.id),
    counterfactualEventIds: normalizeBehaviorTimeline(counterfactual).map((event) => event.id),
    divergence,
    intervention: intervention ? structuredClone(intervention) : null,
    invalidState: hasReachabilityProof
      ? {
          invariantId: String(proofCandidate.invariantId),
          invariant: invariant ? structuredClone(invariant) : null,
          transitionId: String(proofCandidate.transitionId),
          stateDigest: digest(proofCandidate.state),
          evidenceRefs: evidenceRefsForCandidate(invalidCandidates, proofCandidate),
          path: proofCandidate.path ? structuredClone(proofCandidate.path) : null
        }
      : null,
    minimizedPath: minimizedPath
      ? {
          eventIds: requireArray(minimizedPath.events).map((event) => String(event.id || event)),
          originalLength: minimizedPath.originalLength ?? null,
          minimizedLength: minimizedPath.minimizedLength ?? requireArray(minimizedPath.events).length,
          minimality: minimizedPath.minimality || null
        }
      : null,
    replay: replayEvidence
      ? {
          status: String(replayEvidence.status || 'unknown'),
          baselineDigest: replayDigest(baselineReplay),
          counterfactualDigest: replayDigest(counterfactualReplay),
          minimizedDigest: replayDigest(minimizedReplay),
          minimizedInvalid: Boolean(replayEvidence.minimizedInvalid),
          invariantId: replayEvidence.invariantId ? String(replayEvidence.invariantId) : null,
          independent: replayEvidence.independent === true,
          evidenceRefs: unique(replayEvidence.evidenceRefs || [])
        }
      : null,
    evidenceRefs
  };

  const proofHash = digest(proofBody);
  return {
    ...proofBody,
    proofHash,
    proofId: 'proof:' + proofHash.slice(0, 24)
  };
}

export function buildDeepBehaviorProofFromExecution({
  execution = null,
  invariant = null,
  initialState = {},
  replayEvidence = null,
  minimizeReplay = null
} = {}) {
  if (!execution || execution.schema !== 'witness-counterfactual-execution.v1' || execution.execution !== 'completed' || execution.valid !== true) {
    return { schema: 'witness-causal-proof-pipeline.v1', status: 'blocked', reason: 'INVALID_EXECUTION' };
  }
  if (!invariant?.id || invariant.type !== 'forbidden-state') {
    return { schema: 'witness-causal-proof-pipeline.v1', status: 'blocked', reason: 'INVALID_INVARIANT' };
  }

  if (stateMatchesForbiddenInvariant(initialState, invariant)) {
    return {
      schema: 'witness-causal-proof-pipeline.v1',
      status: 'blocked',
      reason: 'INITIAL_STATE_ALREADY_INVALID',
      invariantId: String(invariant.id)
    };
  }

  const snapshots = new Map(
    (Array.isArray(execution.stateSnapshots) ? execution.stateSnapshots : [])
      .map((snapshot) => [String(snapshot.eventId), snapshot])
  );
  const missingEventIds = execution.counterfactualEvents
    .map((event) => String(event.id))
    .filter((eventId) => !snapshots.has(eventId));

  if (missingEventIds.length) {
    return {
      schema: 'witness-causal-proof-pipeline.v1',
      status: 'blocked',
      reason: 'STATE_SNAPSHOTS_MISSING',
      missingEventIds
    };
  }

  const missingEvidenceEventIds = execution.counterfactualEvents
    .map((event) => ({
      eventId: String(event.id),
      refs: [
        ...(event.evidenceRefs || []),
        ...(snapshots.get(String(event.id)).evidenceRefs || [])
      ]
    }))
    .filter(({ refs }) => refs.length === 0)
    .map(({ eventId }) => eventId);

  if (missingEvidenceEventIds.length) {
    return {
      schema: 'witness-causal-proof-pipeline.v1',
      status: 'blocked',
      reason: 'STATE_EVIDENCE_MISSING',
      missingEventIds: missingEvidenceEventIds
    };
  }

  const transitions = execution.counterfactualEvents.map((event) => {
    const snapshot = snapshots.get(String(event.id));
    return {
      id: event.id,
      afterState: structuredClone(snapshot.state),
      evidenceRefs: [
        ...(event.evidenceRefs || []),
        ...(snapshot.evidenceRefs || [])
      ]
    };
  });

  const reachability = findReachableInvalidStates({
    initialState,
    transitions,
    invariants: [invariant]
  });

  const suppliedMinimizedEvents = Array.isArray(replayEvidence?.minimizedEvents)
    ? replayEvidence.minimizedEvents
    : null;
  const suppliedMinimizedPath = suppliedMinimizedEvents?.length
    ? minimizedPathBoundToEvents(suppliedMinimizedEvents, execution.counterfactualEvents)
      ? {
          events: structuredClone(suppliedMinimizedEvents),
          originalLength: execution.counterfactualEvents.length,
          minimizedLength: suppliedMinimizedEvents.length,
          minimality: replayEvidence?.minimality || 'evidence-supplied'
        }
      : { invalid: true }
    : null;

  if (suppliedMinimizedPath?.invalid) {
    return {
      schema: 'witness-causal-proof-pipeline.v1',
      status: 'blocked',
      reason: 'MINIMIZED_REPLAY_EVENT_NOT_IN_EXECUTION'
    };
  }

  const minimizedPath = typeof minimizeReplay === 'function'
    ? minimizePath(execution.counterfactualEvents, minimizeReplay)
    : suppliedMinimizedPath && !suppliedMinimizedPath.invalid
      ? suppliedMinimizedPath
      : null;

  const effectiveReplayEvidence = replayEvidence
    ? {
        ...structuredClone(replayEvidence),
        baselineEvents: replayEvidence.baselineEvents || execution.baselineEvents,
        counterfactualEvents: replayEvidence.counterfactualEvents || execution.counterfactualEvents,
        minimizedEvents: replayEvidence.minimizedEvents || minimizedPath?.events || []
      }
    : null;

  const proof = buildDeepBehaviorProof({
    baseline: execution.baselineEvents,
    counterfactual: execution.counterfactualEvents,
    intervention: execution.intervention,
    invariant,
    reachability,
    minimizedPath,
    replayEvidence: effectiveReplayEvidence
  });
  const verification = verifyDeepBehaviorProof(proof);

  return {
    schema: 'witness-causal-proof-pipeline.v1',
    status: verification.valid ? 'verified' : 'invalid',
    execution: structuredClone(execution),
    comparison: analyzeCounterfactual({
      baseline: execution.baselineEvents,
      variant: execution.counterfactualEvents,
      intervention: execution.intervention
    }),
    reachability,
    minimizedPath,
    proof,
    verification
  };
}

export function verifyDeepBehaviorProof(proof) {
  if (!proof || proof.schema !== PROOF_SCHEMA || typeof proof.proofHash !== 'string') {
    return { valid: false, reason: 'invalid-proof-envelope' };
  }

  const body = structuredClone(proof);
  delete body.proofHash;
  delete body.proofId;
  const calculated = digest(body);
  if (calculated !== proof.proofHash) {
    return { valid: false, reason: 'proof-hash-mismatch', calculated };
  }
  if (proof.proofId !== 'proof:' + proof.proofHash.slice(0, 24)) {
    return { valid: false, reason: 'proof-id-mismatch' };
  }

  const evidenceRefs = unique(proof.evidenceRefs);
  if (!evidenceRefs.length) {
    return { valid: false, reason: 'proof-evidence-missing' };
  }

  const claimLevel = String(proof.claim?.level || 'unknown');
  const canUseWordCause = Boolean(proof.claim?.canUseWordCause);
  const causeAllowed = ['replay-proven', 'full-causal-proof'].includes(claimLevel);
  const expectedRank = {
    hypothesis: 0,
    observed: 1,
    repeated: 2,
    'intervention-supported': 3,
    'replay-proven': 4,
    'full-causal-proof': 5
  }[claimLevel];
  if (canUseWordCause !== causeAllowed || proof.claim?.rank !== expectedRank) {
    return { valid: false, reason: 'claim-level-inconsistent' };
  }

  if (claimLevel === 'full-causal-proof') {
    const path = proof.invalidState?.path;
    const pathEvents = Array.isArray(path?.events) ? path.events : [];
    if (!path?.startStateDigest || !path?.startState || !pathEvents.length) {
      return { valid: false, reason: 'causal-path-missing' };
    }
    if (behaviorDigest(path.startState) !== path.startStateDigest) {
      return { valid: false, reason: 'causal-path-start-digest-mismatch' };
    }
    if (pathEvents.some((event) =>
      !event ||
      !event.eventId ||
      !event.state ||
      !event.stateDigest ||
      behaviorDigest(event.state) !== event.stateDigest ||
      !unique(event.evidenceRefs).length
    )) {
      return { valid: false, reason: 'causal-path-state-evidence-invalid' };
    }
    const lastPathEvent = pathEvents[pathEvents.length - 1];
    if (String(lastPathEvent.eventId) !== String(proof.invalidState.transitionId)) {
      return { valid: false, reason: 'invalid-state-transition-mismatch' };
    }
    if (behaviorDigest(lastPathEvent.state) !== String(proof.invalidState.stateDigest || '')) {
      return { valid: false, reason: 'invalid-state-digest-mismatch' };
    }
    if (!unique(proof.invalidState.evidenceRefs).length) {
      return { valid: false, reason: 'invalid-state-evidence-missing' };
    }

    if (
      !proof.invalidState.invariant ||
      proof.invalidState.invariant.type !== 'forbidden-state' ||
      String(proof.invalidState.invariant.id || '') !== String(proof.invalidState.invariantId || '')
    ) {
      return { valid: false, reason: 'invalid-state-invariant-missing' };
    }

    const verifiedReachability = findReachableInvalidStates({
      initialState: path.startState,
      transitions: pathEvents.map((event) => ({
        id: event.eventId,
        afterState: event.state,
        evidenceRefs: unique(event.evidenceRefs)
      })),
      invariants: [proof.invalidState.invariant]
    });

    const reachedMatch = verifiedReachability.reachableInvalidStates.find((candidate) =>
      String(candidate.transitionId) === String(proof.invalidState.transitionId) &&
      String(candidate.invariantId) === String(proof.invalidState.invariantId) &&
      behaviorDigest(candidate.state) === String(proof.invalidState.stateDigest)
    );

    if (!reachedMatch) {
      return { valid: false, reason: 'invalid-state-invariant-not-reached' };
    }

    const counterfactualEventIds = unique(proof.counterfactualEventIds);
    const baselineEventIds = unique(proof.baselineEventIds);
    if (!counterfactualEventIds.length || !baselineEventIds.length) {
      return { valid: false, reason: 'proof-event-binding-missing' };
    }
    const pathIds = pathEvents.map((event) => String(event.eventId));
    if (pathIds.some((eventId, index) => counterfactualEventIds[index] !== eventId)) {
      return { valid: false, reason: 'causal-path-not-bound-to-counterfactual' };
    }

    const pathEventIds = new Set(pathEvents.map((event) => String(event.eventId)));
    const minimizedEventIds = unique(proof.minimizedPath?.eventIds);
    if (!minimizedEventIds.length || minimizedEventIds.some((eventId) => !pathEventIds.has(eventId))) {
      return { valid: false, reason: 'minimized-path-invalid' };
    }
    if (
      proof.minimizedPath?.minimizedLength !== minimizedEventIds.length ||
      !Number.isInteger(proof.minimizedPath?.originalLength) ||
      proof.minimizedPath.originalLength < proof.minimizedPath.minimizedLength
    ) {
      return { valid: false, reason: 'minimized-path-length-invalid' };
    }

    if (proof.replay?.status !== 'reproduced' || proof.replay?.independent !== true || proof.replay?.minimizedInvalid !== true) {
      return { valid: false, reason: 'replay-proof-missing' };
    }
    if (String(proof.replay.invariantId || '') !== String(proof.invalidState.invariantId || '')) {
      return { valid: false, reason: 'replay-invariant-mismatch' };
    }
    if (proof.intervention?.bounded !== true || proof.intervention?.safe !== true) {
      return { valid: false, reason: 'unsafe-intervention' };
    }
  }

  if (claimLevel === 'replay-proven' && (proof.replay?.status !== 'reproduced' || proof.replay?.independent !== true)) {
    return { valid: false, reason: 'replay-evidence-missing' };
  }

  return {
    valid: true,
    proofId: proof.proofId,
    claimLevel,
    canUseWordCause
  };
}
