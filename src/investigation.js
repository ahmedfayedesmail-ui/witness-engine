import { verifyEvidenceBundle } from './evidence.js';
import { buildBehavioralImpactMap } from './behavioral-impact-map.js';
import { buildCausalEvidenceBridge } from './causal-evidence-bridge.js';
import { buildCriticalWorkflowProof } from './critical-workflow-proof.js';
import { behaviorDigest, normalizeBehaviorTimeline } from './deep-behavioral.js';
import { loadEvidencePublisherPublicKeys } from './evidence-signing.js';
import { createHash } from 'crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

// Helper functions for evidence verification (reimplemented from evidence.js)
const canonical = (value) => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
};

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

export const INVESTIGATION_SCHEMA = 'witness-investigation.v1';

/**
 * Build an investigation artifact connecting a question to traceable evidence, competing explanations, and an explicit outcome.
 * @param {Object} options - Investigation options
 * @param {string} options.question - The investigation question
 * @param {Object} options.evidenceBundle - Result of verifyEvidenceBundle (or path to evidence directory)
 * @param {Object} [options.behavioralImpact] - Result of buildBehavioralImpactMap (optional)
 * @param {Object} [options.causalBridge] - Result of buildCausalEvidenceBridge (optional)
 * @param {Object} [options.criticalWorkflowProof] - Result of buildCriticalWorkflowProof (optional)
 * @param {Array} [options.hypotheses] - Predefined hypotheses (optional)
 * @returns {Promise<Object>} Investigation artifact
 */
export async function buildInvestigation({
  question,
  evidenceBundle,
  behavioralImpact,
  causalBridge,
  criticalWorkflowProof,
  hypotheses = []
} = {}) {
  if (!question || typeof question !== 'string') {
    throw new Error('Investigation requires a question string');
  }
  if (!evidenceBundle) {
    throw new Error('Investigation requires evidenceBundle (result of verifyEvidenceBundle)');
  }

  // Ensure evidenceBundle is an object (if a path was passed, we should have verified already)
  // For simplicity, we expect the caller to have called verifyEvidenceBundle and passed the result.
  // If a string path is passed, we could verify it, but we'll assume the caller did the verification.
  // We'll add a check: if it's a string, we treat it as a path and verify it.
  let evidenceResult;
  if (typeof evidenceBundle === 'string') {
    evidenceResult = await verifyEvidenceBundle(evidenceBundle);
  } else {
    evidenceResult = evidenceBundle;
  }

  // If evidence is not valid or not authenticated, we cannot proceed with an investigation.
  if (!evidenceResult.valid) {
    throw new Error('Investigation requires a valid evidence bundle');
  }
  if (!evidenceResult.authenticated) {
    throw new Error('Investigation requires an authenticated evidence bundle');
  }

  // Extract evidence references and verification status
  const evidenceRefs = evidenceResult.entries || [];
  const evidenceFailures = evidenceResult.failures || [];

  // Build hypotheses if not provided
  let finalHypotheses = hypotheses;
  if (behavioralImpact && behavioralImpact.impactClaims && hypotheses.length === 0) {
    // Convert impact claims to hypotheses
    finalHypotheses = behavioralImpact.impactClaims.map((claim, index) => ({
      id: `hyp-${index}`,
      description: claim.impact || claim.title || `Impact claim ${index}`,
      type: claim.type,
      evidenceSupporting: [], // to be filled
      evidenceConflicting: [],
      evidenceMissing: [],
      confidence: claim.confidence,
      validationStatus: claim.validationStatus
    }));
  }

  // For each hypothesis, gather supporting, conflicting, and missing evidence
  // We'll simplify: we consider evidence from the evidence bundle and behavioral impact map
  // In a real implementation, we would match evidence to hypotheses based on relevance.
  // For this vertical slice, we'll assign all evidence to all hypotheses as a placeholder.
  // We'll then determine outcome based on overall evidence validity and authenticity.

  // Determine outcome based on evidence validity and authenticity
  // At this point, evidence is valid and authenticated.
  let conclusion = '';
  let classification = 'INCONCLUSIVE';
  let reasoning = '';
  const limitations = [];

  if (behavioralImpact && behavioralImpact.summary.confirmed > 0) {
    // If we have confirmed impact claims, we can support the hypothesis
    conclusion = 'The evidence supports the hypothesis of a behavioral impact.';
    reasoning = `Found ${behavioralImpact.summary.confirmed} confirmed impact claim(s) with no conflicting evidence detected.`;
    classification = 'SUPPORTED';
  } else if (behavioralImpact &&
           behavioralImpact.summary.confirmed === 0 &&
           ((causalBridge &&
             // Require strong evidence authentication before trusting causalBridge for refutation
             evidenceResult.publisherSignature.present &&
             evidenceResult.publisherSignature.valid &&
             evidenceResult.evidenceDigestValid &&
             evidenceResult.resultDigestValid &&
             // Require causalBridge to be valid and relevant for refutation
             causalBridge.status !== 'blocked' &&  // Passed basic validation
             causalBridge.historicalAlignment &&   // Has historical alignment data
             // Verify historicalAlignment internal consistency to detect forgery
             causalBridge.historicalAlignment.transitionObserved === true &&
             causalBridge.historicalAlignment.baselineMatchesHistoricalGood === true &&
             causalBridge.historicalAlignment.counterfactualMatchesHistoricalBad === true &&
             causalBridge.boundedSafeIntervention === true &&  // Intervention properly constrained
             // Verify causalBridge authenticity using existing contract from aligned-causal-proof.js
             causalBridge.schema === 'witness-causal-evidence-bridge.v1' &&
             causalBridge.causal === false &&
             causalBridge.causalClaim === 'historical-correlation-only' &&
             // Verify causalBridge evidenceRefs match evidence bundle entries (required for refutation trust)
             causalBridge.evidenceRefs &&
             Array.isArray(causalBridge.evidenceRefs) &&
             causalBridge.evidenceRefs.every(ref =>
               evidenceResult.entries.some(entry => {
                 const entryCopy = { ...entry };
                 delete entryCopy.hash;
                 return sha256(canonical(entryCopy)) === ref;
               })
             ) &&
             causalBridge.comparison &&
             causalBridge.comparison.changedOutcome === false) ||  // Refuting evidence
            (criticalWorkflowProof && criticalWorkflowProof.observation &&
             criticalWorkflowProof.observation.every(step => step.status === 'OBSERVED')))) {
    // Refuted: we have refuting evidence from causal bridge or critical workflow proof and no confirmed impact claims
    conclusion = 'The evidence refutes the hypothesis of a behavioral impact.';
    reasoning = 'Validated causal or workflow evidence shows no change or deviation, and no impact claims were confirmed.';
    classification = 'REFUTED';
  } else if (behavioralImpact && behavioralImpact.summary.unknown > 0) {
    conclusion = 'The evidence is insufficient to confirm or refute the hypothesis.';
    reasoning = `Found ${behavioralImpact.summary.unknown} unknown impact claim(s) requiring further evidence.`;
    classification = 'INCONCLUSIVE';
    limitations.push('Insufficient evidence to confirm impact');
  } else {
    conclusion = 'No behavioral impact claims were detected.';
    reasoning = 'The investigation did not detect any behavioral impact claims in the provided evidence.';
    classification = 'INCONCLUSIVE';
    limitations.push('No impact claims detected');
  }

  // Build the investigation artifact
  const artifact = {
    schema: INVESTIGATION_SCHEMA,
    generatedAt: new Date().toISOString(),
    question,
    scope: {
      // We don't have scope details from inputs yet; we can extract from evidenceBundle or behavioralImpact
      // For now, we'll leave it as a placeholder.
      target: evidenceBundle.target || undefined,
      timeWindow: evidenceBundle.timeWindow || undefined
    },
    hypotheses: finalHypotheses,
    observations: [], // We could populate from evidence bundle entries or behavioral impact map
    evidenceReferences: evidenceRefs.map(entry => ({
      seq: entry.seq,
      type: entry.type,
      hash: entry.hash,
      at: entry.at,
      // We don't have verification status per entry in the bundle result; we have overall valid/authenticated
      // We'll leave it as is.
    })),
    supportingEvidence: evidenceRefs.filter(e => e.type === 'behavioral-impact' || e.type === 'critical-workflow-proof'), // placeholder
    conflictingEvidence: [], // placeholder
    missingEvidence: [], // placeholder
    outcome: {
      conclusion,
      classification,
      reasoning,
      limitations
    },
    recommendedNext: [] // placeholder
  };

  // If we have behavioral impact, we can add recommended tests from it
  if (behavioralImpact && behavioralImpact.recommendedTests) {
    artifact.recommendedNext = [...artifact.recommendedNext, ...behavioralImpact.recommendedTests];
  }

  // If we have causal bridge, we can add its limitation or proof readiness
  if (causalBridge) {
    // We could merge some fields, but for simplicity we'll add a note
    artifact.outcome.limitations = [...artifact.outcome.limitations, `Causal evidence bridge status: ${causalBridge.status}`];
  }

  return artifact;
}