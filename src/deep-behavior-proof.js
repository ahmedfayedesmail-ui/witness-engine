import {
  analyzeCounterfactual,
  behaviorDigest,
  findFirstDivergence,
  normalizeBehaviorTimeline
} from './deep-behavioral.js';

const PROOF_SCHEMA = 'witness-causal-proof.v1';

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}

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

  const hasReachabilityProof = invalidCandidates.length > 0
    && (!invariant || invalidCandidates.some((candidate) => String(candidate.invariantId) === String(invariant.id)));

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
          invariantId: String(invalidCandidates[0].invariantId),
          transitionId: String(invalidCandidates[0].transitionId),
          stateDigest: digest(invalidCandidates[0].state),
          evidenceRefs: unique(invalidCandidates[0].evidenceRefs || [])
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

  const evidenceRefs = unique(proof.evidenceRefs);
  if (!evidenceRefs.length) {
    return { valid: false, reason: 'proof-evidence-missing' };
  }

  return {
    valid: true,
    proofId: proof.proofId,
    claimLevel: proof.claim?.level || 'unknown',
    canUseWordCause: Boolean(proof.claim?.canUseWordCause)
  };
}
