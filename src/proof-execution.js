import { validateAuthorization } from './authorization.js';
import { verifyApplicationCard, verifyProofEngagement } from './proof-engagement.js';
import { verifyCriticalWorkflowsArtifact } from './proof-intake.js';
import { buildRealWorldExecutionRecord } from './real-world-corpus.js';

export const PROOF_EXECUTION_SCHEMA = 'witness-proof-execution.v1';

function required(value, name, max = 2048) {
  const text = String(value ?? '').trim();
  if (!text || text.length > max) throw new Error(name + ' is required and must be a bounded string.');
  return text;
}

function normalizeOrigin(url, name) {
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error();
    return parsed.origin;
  } catch {
    throw new Error(name + ' must be a valid http/https URL.');
  }
}

export function prepareProofExecution({
  applicationCard,
  engagement,
  authorization,
  criticalWorkflows,
  outputDir,
  targetUrl = null,
  repoPath = null
} = {}) {
  if (!verifyApplicationCard(applicationCard)) {
    throw new Error('applicationCard must be a valid witness-application-card.v1 artifact.');
  }
  if (!verifyProofEngagement(engagement)) {
    throw new Error('engagement must be a valid witness-proof-engagement.v1 artifact.');
  }
  if (!verifyCriticalWorkflowsArtifact(criticalWorkflows)) {
    throw new Error('criticalWorkflows must be a valid witness-critical-workflows.v1 artifact.');
  }
  if (applicationCard.applicationId !== engagement.applicationId ||
      applicationCard.fingerprint !== engagement.applicationFingerprint) {
    throw new Error('engagement is not bound to applicationCard.');
  }

  const configured = Array.isArray(criticalWorkflows.workflows) ? criticalWorkflows.workflows : [];
  if (configured.length !== 1) {
    throw new Error('proof execution requires exactly one configured critical workflow.');
  }
  const workflow = configured[0];
  if (workflow.id !== engagement.criticalWorkflowId) {
    throw new Error('critical workflow does not match the proof engagement.');
  }
  if (!applicationCard.criticalWorkflows.some(item => item.id === workflow.id)) {
    throw new Error('critical workflow is not present in the application card.');
  }

  const cardOrigin = normalizeOrigin(applicationCard.environment.baseUrl, 'applicationCard.environment.baseUrl');
  const runUrl = targetUrl
    ? required(targetUrl, 'targetUrl')
    : applicationCard.environment.baseUrl;
  const runOrigin = normalizeOrigin(runUrl, 'targetUrl');
  if (runOrigin !== cardOrigin) {
    throw new Error('targetUrl origin does not match the application card origin.');
  }

  validateAuthorization(authorization, {
    url: runUrl,
    repo: authorization.authorizationType === 'local-repository' ? repoPath : null,
    requiredScopes: ['read', 'safe-exploration']
  });

  if (outputDir == null || String(outputDir).trim() === '') {
    throw new Error('outputDir is required.');
  }

  return {
    schema: PROOF_EXECUTION_SCHEMA,
    version: 1,
    targetUrl: runUrl,
    targetOrigin: runOrigin,
    applicationId: applicationCard.applicationId,
    applicationFingerprint: applicationCard.fingerprint,
    engagementId: engagement.engagementId,
    criticalWorkflowId: workflow.id,
    criticalWorkflow: workflow,
    authorization: {
      type: authorization.authorizationType,
      targetOrigin: authorization.target.origin,
      scopes: [...new Set(authorization.scopes || [])],
      fingerprint: authorization.fingerprint || null
    },
    outputDir: String(outputDir).trim(),
    repositoryRoot: authorization.authorizationType === 'local-repository' ? path.resolve(String(repoPath || '')) : null
  };
}

export function assertAuthenticatedProofEvidence(verification) {
  if (!verification || verification.valid !== true || verification.chainValid !== true ||
      verification.evidenceDigestValid !== true || verification.publisherSignature?.valid !== true ||
      verification.authenticated !== true) {
    throw new Error('proof execution requires a valid chain, evidence digest, and publisher-authenticated evidence bundle.');
  }
  return verification;
}

export function serializeProofExecutionRecord(record) {
  return JSON.stringify(record, null, 2) + '\n';
}

export function buildProofExecutionRecord({
  plan,
  applicationCard,
  engagement,
  authorization,
  criticalWorkflows,
  result,
  evidenceClass = 'OWNER_CONTROLLED_VALIDATION',
  repeatOfRunId = null,
  workflowProof = null
} = {}) {
  if (!plan || plan.schema !== PROOF_EXECUTION_SCHEMA || plan.version !== 1) {
    throw new Error('plan must be a valid witness-proof-execution.v1 plan.');
  }
  if (!result || typeof result !== 'object' || !result.runId) {
    throw new Error('result must contain a WITNESS runId.');
  }
  const executionResult = {
    ...result,
    output: plan.outputDir
  };
  return buildRealWorldExecutionRecord({
    applicationCard,
    engagement,
    authorization,
    criticalWorkflows,
    criticalWorkflowId: plan.criticalWorkflowId,
    result: executionResult,
    evidenceClass,
    repeatOfRunId,
    workflowProof
  });
}
