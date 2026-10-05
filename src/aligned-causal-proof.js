import { buildDeepBehaviorProofFromExecution } from './deep-behavior-proof.js';
import { buildCausalEvidenceBridge } from './causal-evidence-bridge.js';

export const ALIGNED_CAUSAL_PROOF_SCHEMA = 'witness-aligned-causal-proof.v1';

function base(status, extra = {}) {
  return {
    schema: ALIGNED_CAUSAL_PROOF_SCHEMA,
    status,
    causal: false,
    causalClaim: 'historical-correlation-only',
    proof: null,
    verification: null,
    ...extra
  };
}

function validBridge(bridge) {
  return bridge &&
    bridge.schema === 'witness-causal-evidence-bridge.v1' &&
    bridge.causal === false &&
    bridge.causalClaim === 'historical-correlation-only';
}

export function buildAlignedCausalProof({
  historicalWindow = null,
  counterfactualExecution = null,
  replayEvidence = null,
  invalidStateEvidence = null,
  invariant = null,
  initialState = {},
  minimizeReplay = null
} = {}) {
  const bridge = buildCausalEvidenceBridge({
    historicalWindow,
    counterfactualExecution,
    replayEvidence,
    invalidStateEvidence
  });

  if (!validBridge(bridge)) {
    return base('blocked', {
      reason: 'BRIDGE_INVALID',
      bridge
    });
  }

  if (!bridge.proofReadiness.replayProvenReady) {
    return base('blocked', {
      reason: 'REPLAY_PROOF_ALIGNMENT_REQUIRED',
      bridge
    });
  }

  const pipeline = buildDeepBehaviorProofFromExecution({
    execution: counterfactualExecution,
    invariant,
    initialState,
    replayEvidence,
    minimizeReplay
  });

  if (!pipeline || pipeline.schema !== 'witness-causal-proof-pipeline.v1') {
    return base('blocked', {
      reason: 'PROOF_PIPELINE_INVALID',
      bridge
    });
  }

  const proof = pipeline.proof || null;
  const verification = pipeline.verification || { valid: false, reason: 'PROOF_VERIFICATION_MISSING' };

  if (pipeline.status !== 'verified' || verification.valid !== true || !proof) {
    return base('blocked', {
      reason: 'VERIFIED_CAUSAL_PROOF_REQUIRED',
      bridge,
      pipeline
    });
  }

  const claimLevel = String(proof.claim?.level || '');
  if (!['replay-proven', 'full-causal-proof'].includes(claimLevel)) {
    return base('blocked', {
      reason: 'CAUSAL_CLAIM_LEVEL_TOO_LOW',
      bridge,
      pipeline
    });
  }

  if (
    claimLevel === 'full-causal-proof' &&
    bridge.proofReadiness.fullCausalProofReady !== true
  ) {
    return base('blocked', {
      reason: 'FULL_PROOF_ALIGNMENT_REQUIRED',
      bridge,
      pipeline
    });
  }

  return {
    schema: ALIGNED_CAUSAL_PROOF_SCHEMA,
    status: 'verified',
    causal: true,
    causalClaim: claimLevel,
    bridge,
    proof,
    verification,
    proofPipeline: {
      schema: pipeline.schema,
      comparison: pipeline.comparison,
      reachability: pipeline.reachability,
      minimizedPath: pipeline.minimizedPath
    },
    limitation: claimLevel === 'full-causal-proof'
      ? 'The causal claim is emitted only after the existing proof builder and independent verifier both validate the supplied bounded evidence. Historical evidence remains localization context, not standalone commit causality.'
      : 'The replay-proven claim is emitted only after the existing proof builder and verifier validate the independent replay evidence. Historical alignment is supporting context and does not independently establish causality.'
  };
}
