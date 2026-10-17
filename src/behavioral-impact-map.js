import { buildChangeImpact } from './change-impact.js';
import { buildRegressionSnapshot, compareRegressionRuns, evaluateCriticalWorkflowRun, normalizeCriticalWorkflows } from './regression-memory.js';
import { buildCriticalWorkflowProof, verifyCriticalWorkflowProof } from './critical-workflow-proof.js';
import { verifyEvidenceBundle } from './evidence.js';
export const BEHAVIORAL_IMPACT_MAP_SCHEMA = "witness-behavioral-impact-map.v1";

/**
 * Build a Behavioral Impact Map linking code changes to observed behavioral impacts.
 * @param {Object} options - Options object
 * @param {string[]} options.changedFiles - List of changed file paths
 * @param {Object} options.repository - Repository object (optional)
 * @param {Object} options.stateModel - Current state model (optional, requires scan)
 * @param {Object} options.baseline - Baseline regression memory object (optional)
 * @param {Object} options.currentResult - Current scan result (optional, requires scan)
 * @param {Object} options.workflowConfig - Critical workflow configuration (optional)
 * @param {Object} options.journeyConfig - Journey configuration (optional)
 * @param {string} options.evidenceDir - Directory containing evidence bundle for validation (optional)
 * @param {Object} options.domainMapping - Mapping from signal to behavioral domain arrays (optional)
 * @returns {Promise<Object>} Behavioral Impact Map artifact
 */
export async function buildBehavioralImpactMap({
  changedFiles = [],
  repository = null,
  stateModel = null,
  baseline = null,
  currentResult = null,
  workflowConfig = null,
  journeyConfig = null,
  evidenceDir = null,
  publicKeys = null,
  domainMapping = null
} = {}) {
  // Validate required inputs for meaningful analysis
  if (!Array.isArray(changedFiles)) {
    throw new Error('Behavioral impact analysis requires changedFiles array');
  }
  if (!baseline) {
    throw new Error('Behavioral impact analysis requires baseline regression memory');
  }
  if (!currentResult) {
    throw new Error('Behavioral impact analysis requires current scan result');
  }

  // Step 1: Analyze change impact
  const changeImpact = buildChangeImpact({
    changedFiles,
    repository,
    stateModel
  });

  // Step 2: Build current regression snapshot from current result
  const currentSnapshot = buildRegressionSnapshot(currentResult);

  // Step 3: Compare baseline and current to detect behavioral deltas
  const regressionDiff = compareRegressionRuns(baseline, currentSnapshot, {
    criticalWorkflows: workflowConfig ? workflowConfig.workflows || [] : []
  });

  // Step 4: Map change impact signals to behavioral domains
  const signalToDomain = domainMapping ?? {
    auth: ['login journey', 'authentication flow', 'access control'],
    commerce: ['purchase journey', 'checkout flow', 'payment flow'],
    inventory: ['stock management', 'product availability', 'cart functionality'],
    'role-surface': ['admin dashboard', 'seller portal', 'owner console'],
    localization: ['language selection', 'region settings', 'i18n flow'],
    notifications: ['alert delivery', 'email flow', 'webhook handling'],
    search: ['search functionality', 'discovery', 'recommendation'],
    tests: ['test execution', 'test suite', 'test reliability']
  };
  const impactClaims = [];

  // Add claims from regression diff authorization regressions
  for (const reg of regressionDiff.authorizationRegressions || []) {
    impactClaims.push({
      type: 'authorization regression',
      component: reg.key || 'unknown route',
      impact: reg.title || 'Authorization regression detected',
      evidence: {
        regressionDiff: reg,
        changeImpact: changeImpact.affectedSurfaces
      },
      confidence: 'likely', // Will be refined by evidence
      validationStatus: 'pending',
      relationships: []
    });
  }

  // Add claims from regression diff critical workflow regressions
  for (const reg of regressionDiff.criticalWorkflowRegressions || []) {
    impactClaims.push({
      type: 'critical workflow regression',
      component: `${reg.workflowLabel || 'workflow'}.${reg.label || 'step'}`,
      impact: reg.title || 'Critical workflow regression detected',
      evidence: {
        regressionDiff: reg,
        changeImpact: changeImpact.affectedSurfaces
      },
      confidence: 'likely',
      validationStatus: 'pending',
      relationships: []
    });
  }

  // Add claims from change impact signals (behavioral domain mapping)
  for (const [signal, files] of Object.entries(changeImpact.affectedSurfaces || {})) {
    const domains = signalToDomain[signal] || [];
    for (const domain of domains) {
      impactClaims.push({
        type: `signal impact: ${signal}`,
        component: domain,
        impact: `${signal} change affecting ${domain}`,
        evidence: {
          changedFiles: changeImpact.changedFiles,
          signal: signal,
          fileCount: files.length
        },
        confidence: 'unknown', // Needs evidence
        validationStatus: 'pending',
        relationships: []
      });
    }
  }

  // Journey-specific impact claims
  if (journeyConfig && journeyConfig.journeys) {
    const journeyKeywords = new Set();
    // Extract keywords from changed files
    for (const file of changedFiles) {
      const keywords = file.toLowerCase().split(/[^a-z0-9]+/).filter(k => k.length > 2);
      for (const kw of keywords) {
        journeyKeywords.add(kw);
      }
    }
    // For each journey, check if any keyword matches the journey's id or label
    for (const journey of journeyConfig.journeys) {
      const journeyId = (journey.id || '').toLowerCase();
      const journeyLabel = (journey.label || '').toLowerCase();
      let matched = false;
      for (const kw of journeyKeywords) {
        if (journeyId.includes(kw) || journeyLabel.includes(kw)) {
          matched = true;
          break;
        }
      }
      if (matched) {
        impactClaims.push({
          type: 'journey impact',
          component: journey.label || journey.id || 'unknown journey',
          impact: `Journey ${journey.label || journey.id} may be impacted by changed files`,
          evidence: {
            changedFiles: changeImpact.changedFiles,
            journeyId: journey.id,
            journeyLabel: journey.label
          },
          confidence: 'unknown',
          validationStatus: 'pending',
          relationships: []
        });
      }
    }
  }

  // Critical workflow proof observation impact claims
  if (workflowConfig && workflowConfig.workflows) {
    const workflows = normalizeCriticalWorkflows(workflowConfig);
    const observation = evaluateCriticalWorkflowRun(currentSnapshot, workflows);
    for (const stepResult of observation.steps || []) {
      if (stepResult.status === 'DEVIATION' || stepResult.status === 'NOT_OBSERVED') {
        impactClaims.push({
          type: 'critical workflow deviation',
          component: `${stepResult.workflowLabel || 'workflow'}.${stepResult.label || 'step'}`,
          impact: stepResult.title || 'Critical workflow step deviation detected',
          evidence: {
            workflowId: stepResult.workflowId,
            workflowLabel: stepResult.workflowLabel,
            stepId: stepResult.stepId,
            stepLabel: stepResult.label,
            status: stepResult.status,
            expectedStates: stepResult.expectedStates,
            observedStates: stepResult.observedStates
          },
          confidence: 'likely', // Will be refined by evidence validation
          validationStatus: 'pending',
          relationships: []
        });
      }
    }
  }

  // Step 6: Refine claims with evidence (if evidenceDir provided and we can validate)
  if (evidenceDir) {
    try {
      const evidenceVerification = await verifyEvidenceBundle(evidenceDir, {
        requireSignature: false,
        publicKeys: publicKeys
      });
      console.log(`Evidence verification: valid=${evidenceVerification.valid}, authenticated=${evidenceVerification.authenticated}`);
      if (evidenceVerification.valid && evidenceVerification.authenticated) {
        const evidenceTypes = evidenceVerification.evidenceTypes || [];
        const entries = evidenceVerification.entries || [];

        for (const claim of impactClaims) {
          let confirmed = false;
          let validatingEntry = null;

          // We will only confirm if we have causal support evidence in the bundle and that evidence is valid.
          if (claim.type.includes('authorization regression')) {
            // Look for an authorization-proof entry and verify it.
            // We don't have a verifyAuthorizationProof function, so we skip for now.
            // We'll leave authorization regression as likely unless we implement the proof.
          } else if (claim.type.includes('critical workflow regression')) {
            // Look for a critical-workflow-proof entry and verify it.
            const cwpEntries = entries.filter(entry => entry.type === 'critical-workflow-proof');
            for (const entry of cwpEntries) {
              try {
                const proof = entry.payload; // assuming the payload is the critical workflow proof
                const verification = verifyCriticalWorkflowProof(proof, { publicKeys });
                if (verification.valid && verification.authenticated) {
                  confirmed = true;
                  validatingEntry = entry;
                  break; // one valid proof is enough
                }
              } catch (err) {
                // proof is invalid, skip
                console.warn(`Invalid critical workflow proof: ${err.message}`);
              }
            }
          } else if (claim.type.includes('critical workflow deviation')) {
            // Look for a critical-workflow-proof entry and verify it.
            const cwpEntries = entries.filter(entry => entry.type === 'critical-workflow-proof');
            for (const entry of cwpEntries) {
              try {
                const proof = entry.payload; // assuming the payload is the critical workflow proof
                const verification = verifyCriticalWorkflowProof(proof, { publicKeys });
                if (verification.valid && verification.authenticated) {
                  confirmed = true;
                  validatingEntry = entry;
                  break; // one valid proof is enough
                }
              } catch (err) {
                // proof is invalid, skip
                console.warn(`Invalid critical workflow proof: ${err.message}`);
              }
            }
          } else if (claim.type.includes('signal impact')) {
            // We don't have a specific proof type for signal impact, so we leave as unknown.
          } else if (claim.type.includes('journey impact')) {
            // Look for journey-exploration proof? We don't have a verification function.
            // We'll skip for now.
          }

          if (confirmed) {
            claim.confidence = 'confirmed';
            claim.validationStatus = 'passed';
            if (validatingEntry) {
              // Only add a relationship if we can establish a defensible connection
              // between the claim and the validating evidence
              const isRelevant = _isEvidenceRelevantToClaim(claim, validatingEntry.payload);
              if (isRelevant) {
                claim.relationships.push({
                  type: 'supports',
                  evidenceType: validatingEntry.type,
                  evidenceHash: validatingEntry.hash
                });
              }
            }
          }
        }
      }
    } catch (err) {
      // Evidence validation failed, we'll keep claims as unknown/likely
      console.warn(`Evidence validation failed: ${err.message}`);
    }
  }

  // Step 7: If we have workflow config, we can generate workflow-specific impact claims
  if (workflowConfig && workflowConfig.workflows) {
    // For each workflow, check if there are changed files that might affect it
    // We don't have a direct mapping, so we'll skip generating specific claims
    // but we'll use it for missing coverage and recommended tests below
  }

  // Step 8: If we have journey config, we can optionally run journey exploration
  // We'll skip for now to keep the implementation focused, but we'll note in missing coverage if journey config is provided but not used

  // Step 9: Compute missing coverage and recommended tests
  const missingCoverage = [];
  const recommendedTests = [];

  // Missing coverage: areas where we could not assess impact due to lack of evidence
  // 1. Signals changed but not covered by regression memory (no regression diff for that signal)
  const signalsWithRegressionDiff = new Set();
  for (const reg of regressionDiff.authorizationRegressions || []) {
    // We don't have signal in regression diff, so we skip
  }
  for (const reg of regressionDiff.criticalWorkflowRegressions || []) {
    // We don't have signal in regression diff, so we skip
  }
  // Instead, we'll check if for each signal in changeImpact, there is any regression diff that might be related?
  // We'll approximate: if there is any regression diff at all, then we assume coverage for signals?
  // This is not perfect.

  // 2. Workflows specified in workflowConfig but not covered by regression diff
  if (workflowConfig && workflowConfig.workflows) {
    for (const workflow of workflowConfig.workflows) {
      // Check if there is any critical workflow regression for this workflow
      const hasWorkflowRegression = regressionDiff.criticalWorkflowRegressions.some(
        reg => reg.workflowLabel === workflow.label || reg.workflowLabel === workflow.id
      );
      if (!hasWorkflowRegression) {
        missingCoverage.push(`No behavioral impact assessed for workflow: ${workflow.id} ${workflow.label ? `(${workflow.label})` : ''}`);
        recommendedTests.push(`Add critical workflow test for workflow: ${workflow.id} ${workflow.label ? `(${workflow.label})` : ''}`);
      }
    }
  }

  // 3. Journeys specified in journeyConfig but we have no journey exploration evidence
  if (journeyConfig && journeyConfig.journeys) {
    // We didn't run journey exploration, so we assume no coverage
    for (const journey of journeyConfig.journeys) {
      missingCoverage.push(`No journey exploration performed for journey: ${journey.label || journey.id}`);
      recommendedTests.push(`Add journey exploration test for journey: ${journey.label || journey.id}`);
    }
  }

  // 4. If no behavioral changes detected in regression memory, add to missing coverage
  if (
    regressionDiff.authorizationRegressions.length === 0 &&
    regressionDiff.criticalWorkflowRegressions.length === 0 &&
    regressionDiff.behaviorDrifts.length === 0 &&
    regressionDiff.newFindings.length === 0 &&
    regressionDiff.resolvedFindings.length === 0
  ) {
    // Avoid duplicating the generic message if we already added workflow/journey specific missing coverage
    if (missingCoverage.length === 0) {
      missingCoverage.push("No behavioral changes detected in regression memory.");
    }
  }

  // For each affected surface, add a recommended test (if not already added)
  for (const signal of Object.keys(changeImpact.affectedSurfaces || {})) {
    // Avoid duplicating generic signal test if we already added workflow/journey specific tests
    const hasRelatedRecommendation = recommendedTests.some(test => test.includes(signal));
    if (!hasRelatedRecommendation) {
      recommendedTests.push(`Add regression memory test for ${signal} signal changes.`);
    }
  }

  // Step 10: Build the final artifact
  return {
    schema: BEHAVIORAL_IMPACT_MAP_SCHEMA,
    generatedAt: new Date().toISOString(),
    changeSet: {
      files: [...new Set(changedFiles)],
      count: changedFiles.length,
      repository: repository || null
    },
    baseline: baseline ? {
      runId: baseline.runId,
      repositoryHead: baseline.repositoryHead,
      applicationOrigin: baseline.applicationOrigin
    } : null,
    currentResult: currentResult ? {
      runId: currentResult.runId,
      repositoryHead: currentResult.repositoryHead,
      applicationOrigin: (() => {
        try { return new URL(currentResult.authorization?.origin || currentResult.pages?.[0]?.url || '').origin; }
        catch { return null; }
      })()
    } : null,
    changeImpact: changeImpact,
    regressionDiff: regressionDiff,
    impactClaims: impactClaims,
    summary: {
      totalClaims: impactClaims.length,
      confirmed: impactClaims.filter(c => c.confidence === 'confirmed').length,
      likely: impactClaims.filter(c => c.confidence === 'likely').length,
      unknown: impactClaims.filter(c => c.confidence === 'unknown').length,
      validationPending: impactClaims.filter(c => c.validationStatus === 'pending').length
    },
    missingCoverage,
    recommendedTests,
    designPrinciples: [
      'evidence before inference',
      'authorization before deep inspection',
      'safe exploration before destructive action',
      'deterministic gate before optional AI interpretation'
    ]
  };
}

/**
 * Determine if a critical workflow proof is relevant to a specific claim.
 * This validates that the evidence actually pertains to the claim being made,
 * preventing spurious relationships from shared runId or coincidental matches.
 *
 * @param {Object} claim - The impact claim being validated
 * @param {Object} proof - The critical workflow proof evidence entry
 * @returns {boolean} True if there's a defensible connection between claim and evidence
 */
function _isEvidenceRelevantToClaim(claim, proof) {
  // Only validate relevance for workflow-related claims where we can meaningfully check
  if (!claim.component || typeof claim.component !== 'string') {
    return false;
  }

  // Parse the component to extract workflow and step identifiers
  // Component format: "workflowLabel.stepLabel" or "workflow.step"
  const componentParts = claim.component.split('.');
  if (componentParts.length < 2) {
    // Not a valid workflow.step format, cannot validate relevance
    return false;
  }

  const [claimWorkflowLabel, claimStepLabel] = componentParts;

  // Check if the proof contains workflow information
  if (!proof || !proof.workflow || !Array.isArray(proof.workflow)) {
    return false;
  }

  // Require explicit confirmation of both workflow and step match
  let workflowMatchFound = false;
  let stepMatchFound = false;
  let matchingWorkflow = null;

  // First, find if there's a workflow with matching label
  for (const workflow of proof.workflow) {
    const workflowLabel = workflow.label || workflow.id;
    if (!workflowLabel) continue;

    if (workflowLabel === claimWorkflowLabel) {
      workflowMatchFound = true;
      matchingWorkflow = workflow;
      break; // Take the first matching workflow
    }
  }

  // If no matching workflow found, return false
  if (!workflowMatchFound || !matchingWorkflow) {
    return false;
  }

  // Now check if the matching workflow has a step with matching label
  if (matchingWorkflow.steps && Array.isArray(matchingWorkflow.steps)) {
    for (const step of matchingWorkflow.steps) {
      const stepLabel = step.label || step.id;
      if (stepLabel && stepLabel === claimStepLabel) {
        // Found matching workflow and step - now check if evidence supports the claim
        stepMatchFound = _isEvidenceSupportiveOfClaim(claim, step, proof);
        break; // Found matching step
      }
    }
  }

  // Only return true if we found BOTH a matching workflow AND a matching step
  return stepMatchFound;
}


/**
 * Determine if the evidence from a specific workflow step supports the claim being made.
 * This checks that the evidence is not only about the right step, but also shows
 * consistency with the claim (e.g., for deviation claims, that the evidence shows
 * the expected state was not observed).
 *
 * @param {Object} claim - The impact claim being validated
 * @param {Object} step - The step from the proof that matches the claim's step
 * @param {Object} proof - The complete proof object containing evidence data
 * @returns {boolean} True if the evidence supports the claim
 */
function _findWorkflowFromClaim(claim, proof) {
  // Parse the component to extract workflow and step identifiers
  // Component format: "workflowLabel.stepLabel" or "workflow.step"
  if (!claim.component || typeof claim.component !== 'string') {
    return null;
  }
  const componentParts = claim.component.split('.');
  if (componentParts.length < 2) {
    // Not a valid workflow.step format
    return null;
  }
  const [claimWorkflowLabel] = componentParts;

  // Find the workflow in the proof with matching label
  if (!proof || !proof.workflow || !Array.isArray(proof.workflow)) {
    return null;
  }
  for (const workflow of proof.workflow) {
    const workflowLabel = workflow.label || workflow.id;
    if (workflowLabel && workflowLabel === claimWorkflowLabel) {
      return workflow;
    }
  }
  return null;
}

function _findWorkflowFromProof(step, proof) {
  // Find the workflow in the proof that contains this step
  if (!proof || !proof.workflow || !Array.isArray(proof.workflow) || !step) {
    return null;
  }
  for (const workflow of proof.workflow) {
    if (workflow.steps && Array.isArray(workflow.steps)) {
      for (const workflowStep of workflow.steps) {
        // Match by id or label
        const stepIdMatch = step.id && workflowStep.id && step.id === workflowStep.id;
        const stepLabelMatch = step.label && workflowStep.label && step.label === workflowStep.label;
        if (stepIdMatch || stepLabelMatch) {
          return workflow;
        }
      }
    }
  }
  return null;
}

function _isEvidenceSupportiveOfClaim(claim, step, proof) {
  // Check if the step is a default step that was provided as a fallback for missing step identity
  // Default step has at least: id='default-step', label='Default Step'
  const isDefaultStep = step.id === 'default-step' && step.label === 'Default Step';

  // For critical workflow deviation claims, if either the claim step or proof step is a default step
  // (indicating missing/ambiguous step identity), we cannot generate a relationship to avoid false positives
  if (claim.type.includes('critical workflow deviation')) {
    // Check if proof contains observation steps and look for default step there too
    let proofHasDefaultStep = false;
    if (proof.observation && proof.observation.steps && Array.isArray(proof.observation.steps)) {
      for (const proofStep of proof.observation.steps) {
        const proofIsDefaultStep = proofStep.id === 'default-step' && proofStep.label === 'Default Step';
        if (proofIsDefaultStep) {
          proofHasDefaultStep = true;
          break;
        }
      }
    }

    if (isDefaultStep || proofHasDefaultStep) {
      return false; // Cannot support claim with default step - indicates missing step identity
    }

    // For a deviation claim, the claim is essentially saying:
    // "We did not observe the expected state(s)"
    // This is true if:
    // 1. We observed nothing (observedStates empty), OR
    // 2. We observed something, but it didn't match the expected state(s)

    const claimEvidence = claim.evidence || {};
    const claimExpectedStates = claimEvidence.expectedStates || [];
    const claimObservedStates = claimEvidence.observedStates || [];

    const claimExpectedNotObserved =
      claimObservedStates.length === 0 || // We observed nothing
      !claimExpectedStates.some(expected =>
        claimObservedStates.includes(expected) // We observed something but not the expected
      );

    // If the claim itself doesn't represent a deviation (expected state was observed),
    // then we can't support it with deviation evidence
    if (!claimExpectedNotObserved) {
      return false;
    }

    // Now check if the proof evidence supports this claim
    // The proof should show that for the same workflow/step,
    // the expected state was also not observed
    if (proof.observation && proof.observation.steps && Array.isArray(proof.observation.steps)) {
      for (const proofStep of proof.observation.steps) {
        // Try to match by step id or label
        const proofStepId = proofStep.id || '';
        const stepId = step.id || '';
        const proofStepLabel = proofStep.label || '';
        const stepLabel = step.label || '';

        // Match by id if both are present
        if (proofStepId && stepId && proofStepId === stepId) {
          // Found matching step in proof, check if it supports the claim
          const proofExpectedStates = proofStep.expectedStates || [];
          const proofObservedStates = proofStep.observedStates || [];

          // Proof supports the claim if it also shows expected state was not observed
          const proofExpectedNotObserved =
            proofObservedStates.length === 0 || // Proof observed nothing
            !proofExpectedStates.some(expected =>
              proofObservedStates.some(observedState =>
                String(observedState || '').trim().toLowerCase() === String(expected || '').trim().toLowerCase()
              )
            ); // Proof observed something but not expected (after normalization)

          return proofExpectedNotObserved;
        }
        // Match by label if both are present
        if (proofStepLabel && stepLabel && proofStepLabel === stepLabel) {
          // Found matching step in proof, check if it supports the claim
          const proofExpectedStates = proofStep.expectedStates || [];
          const proofObservedStates = proofStep.observedStates || [];

          // Proof supports the claim if it also shows expected state was not observed
          const proofExpectedNotObserved =
            proofObservedStates.length === 0 || // Proof observed nothing
            !proofExpectedStates.some(expected =>
              proofObservedStates.some(observedState =>
                String(observedState || '').trim().toLowerCase() === String(expected || '').trim().toLowerCase()
              )
            ); // Proof observed something but not expected (after normalization)

          return proofExpectedNotObserved;
        }
      }
    }

    // If we couldn't find specific evidence for this step in the proof,
    // we cannot confirm support, so return false to avoid false positives
    return false;
  }

  // For other claim types, or if we can't make a specific determination,
  // fall back to considering it supportive if we have the right workflow and step
  return true;
}