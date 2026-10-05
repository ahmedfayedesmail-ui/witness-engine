import {
  analyzeCounterfactual,
  behaviorDigest,
  findFirstDivergence,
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
    divergence,
    intervention: intervention ? structuredClone(intervention) : null,
    invalidState: hasReachabilityProof
      ? {
          invariantId: String(proofCandidate.invariantId),
          transitionId: String(proofCandidate.transitionId),
          stateDigest: digest(proofCandidate.state),
          evidenceRefs: unique(proofCandidate.evidenceRefs || []),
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
  if (canUseWordCause !== causeAllowed) {
    return { valid: false, reason: 'claim-level-inconsistent' };
  }

  if (claimLevel === 'full-causal-proof') {
    if (!proof.invalidState?.path?.startStateDigest || !Array.isArray(proof.invalidState.path.events) || !proof.invalidState.path.events.length) {
      return { valid: false, reason: 'causal-path-missing' };
    }
    if (!Array.isArray(proof.minimizedPath?.eventIds) || !proof.minimizedPath.eventIds.length) {
      return { valid: false, reason: 'minimized-path-missing' };
    }
    if (proof.replay?.status !== 'reproduced' || proof.replay?.independent !== true || proof.replay?.minimizedInvalid !== true) {
      return { valid: false, reason: 'replay-proof-missing' };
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
