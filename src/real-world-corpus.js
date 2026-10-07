import crypto from 'node:crypto';
import path from 'node:path';
import { verifyApplicationCard, verifyProofEngagement } from './proof-engagement.js';
import { verifyProofFriction } from './proof-friction.js';
import { verifyAuthorizationSignature, normalizeTarget } from './authorization.js';
import { normalizeCriticalWorkflows } from './regression-memory.js';

export const REAL_WORLD_EXECUTION_SCHEMA = 'witness-real-world-execution.v1';
const EVIDENCE_CLASSES = new Set(['OWNER_CONTROLLED_VALIDATION','PUBLIC_SANDBOX_VALIDATION','CUSTOMER_CONFIRMED_VALUE']);
const OUTCOME_STATUSES = new Set(['MEASURED','REPEATABLE','DEVIATION','UNSUPPORTED','BLOCKED','UNKNOWN']);

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}
function sha256(value) { return crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex'); }
function required(value, name) {
  const text = String(value ?? '').trim();
  if (!text || text.length > 2048) throw new Error(name + ' must be a bounded string.');
  return text;
}
function assertArray(value, name) { if (!Array.isArray(value)) throw new Error(name + ' must be an array.'); }

function summarizeResult(result) {
  if (!result || typeof result !== 'object') throw new Error('result is required.');
  const summary = result.summary || {};
  return {
    runId: required(result.runId, 'result.runId'),
    repositoryHead: result.repository?.git?.head ?? null,
    pagesObserved: Number.isInteger(summary.pagesVisited) ? summary.pagesVisited : (result.pages || []).length,
    routesObserved: Number.isInteger(summary.routesDiscovered) ? summary.routesDiscovered : (result.graph?.nodes || []).length,
    statesObserved: Number.isInteger(summary.statesObserved) ? summary.statesObserved : null,
    actionsInventoried: Number.isInteger(summary.actionsInventoried) ? summary.actionsInventoried : null,
    safeActionsExecuted: Number.isInteger(summary.safeActionsExecuted) ? summary.safeActionsExecuted : null,
    confirmedFindings: Number.isInteger(summary.confirmedFindings) ? summary.confirmedFindings : null,
    blockedCount: Array.isArray(summary.blocked) ? summary.blocked.length : 0
  };
}

function outcomeFrom(result, repeatOfRunId = null, workflowProof = null) {
  const summary = result.summary || {};
  if (Array.isArray(summary.blocked) && summary.blocked.length) return 'BLOCKED';
  if (result.unsupported === true || result.status === 'UNSUPPORTED') return 'UNSUPPORTED';
  if (result.deviation === true || result.status === 'DEVIATION') return 'DEVIATION';
  if (workflowProof?.observation?.steps?.some(step => step.status === 'DEVIATION')) return 'DEVIATION';
  if (workflowProof?.observation?.steps?.some(step => step.status === 'NOT_OBSERVED')) return 'UNKNOWN';
  if (repeatOfRunId) return 'REPEATABLE';
  if (result.runCompleted === false) return 'UNKNOWN';
  return 'MEASURED';
}

export function buildRealWorldExecutionRecord({ applicationCard, engagement, authorization, criticalWorkflows, criticalWorkflowId, result, friction = null, evidenceClass = 'OWNER_CONTROLLED_VALIDATION', repeatOfRunId = null, workflowProof = null, notes = null } = {}) {
  if (!verifyApplicationCard(applicationCard)) throw new Error('applicationCard must be a valid witness-application-card.v1 artifact.');
  if (!verifyProofEngagement(engagement)) throw new Error('engagement must be a valid witness-proof-engagement.v1 artifact.');
  if (engagement.applicationId !== applicationCard.applicationId || engagement.applicationFingerprint !== applicationCard.fingerprint) throw new Error('engagement is not bound to applicationCard.');
  if (!EVIDENCE_CLASSES.has(evidenceClass)) throw new Error('evidenceClass is unsupported.');
  const normalizedTarget = normalizeTarget(applicationCard.environment.baseUrl);
  const auth = authorization || {};
  if (auth.authorizationType !== 'local-repository' && auth.authorizationType !== 'domain-verified') throw new Error('An explicit WITNESS authorization grant is required.');
  if (!verifyAuthorizationSignature(auth)) throw new Error('authorization grant signature verification failed.');
  if (auth.target?.origin !== normalizedTarget.origin) throw new Error('authorization grant target does not match application target.');
  if (auth.authorizationType === 'local-repository') {
    const authorizedRoot = path.resolve(String(auth.repo?.root || ''));
    const resultRoot = path.resolve(String(result.repository?.root || ''));
    if (!auth.repo?.root || !result.repository?.root || authorizedRoot !== resultRoot) {
      throw new Error('authorization grant repository does not match the repository measured by WITNESS.');
    }
  }
  for (const scope of ['read','safe-exploration']) if (!auth.scopes?.includes(scope)) throw new Error('authorization grant is missing required scope: ' + scope + '.');
  const workflows = normalizeCriticalWorkflows(criticalWorkflows);
  if (!criticalWorkflowId || !workflows.some(workflow => workflow.id === criticalWorkflowId)) throw new Error('criticalWorkflowId must reference a configured workflow.');
  if (workflowProof == null) {
    throw new Error('workflowProof is required for a real-world execution record.');
  }
  if (workflowProof.schema !== 'witness-critical-workflow-proof.v1' || !workflowProof.publisherSignature?.signature) {
    throw new Error('workflowProof must be a signed witness-critical-workflow-proof.v1 artifact.');
  }
  if (workflowProof.source?.runId !== String(result.runId)) {
    throw new Error('workflowProof source run does not match result.runId.');
  }
  if (!(workflowProof.workflow || []).some(workflow => workflow.id === criticalWorkflowId)) {
    throw new Error('workflowProof does not reference the selected critical workflow.');
  }
  if (friction != null && !verifyProofFriction(friction)) throw new Error('friction must be a valid witness-proof-friction.v1 artifact.');
  assertArray(result.pages || [], 'result.pages');
  const summary = summarizeResult(result);
  const record = {
    schema: REAL_WORLD_EXECUTION_SCHEMA,
    version: 1,
    evidenceClass,
    application: {applicationId: applicationCard.applicationId, fingerprint: applicationCard.fingerprint, environment: {...applicationCard.environment}, targetOrigin: normalizedTarget.origin},
    authorization: {authorizationType: auth.authorizationType, targetOrigin: auth.target?.origin || null, scopes: [...new Set(auth.scopes || [])], fingerprint: auth.fingerprint || null},
    criticalWorkflow: {
      workflowId: criticalWorkflowId,
      proof: workflowProof ? {
        reference: workflowProof.reference || result.workflowProofOutput || null,
        fingerprint: workflowProof.fingerprint || null,
        observationStatus: workflowProof.observation?.status || 'UNKNOWN',
        stepStatuses: (workflowProof.observation?.steps || []).map(step => ({stepId: step.stepId,status: step.status}))
      } : null
    },
    architecture: result.repository?.architectureEvidence || {
      schema:'witness-architecture-evidence.v1', version:1,
      framework:{status:'UNKNOWN',value:null,signals:[]},
      frontendArchitecture:{status:'UNKNOWN',value:null,signals:[]},
      backendArchitecture:{status:'UNKNOWN',value:null,signals:[]},
      runtime:{status:'UNKNOWN',value:null,signals:[]},
      bundler:{status:'UNKNOWN',value:null,signals:[]},
      apiStyle:{status:'UNKNOWN',value:null,signals:[]},
      dataLayer:{status:'UNKNOWN',value:null,signals:[]},
      repositoryShape:{status:'UNKNOWN',value:null,signals:[]},
      source:{manifestPath:'package.json',available:false}
    },
    execution: {runId: summary.runId, repositoryHead: summary.repositoryHead, repeatOfRunId: repeatOfRunId || null, outcomeStatus: outcomeFrom(result, repeatOfRunId, workflowProof), summary},
    evidence: {bundleReference: result.output || null, evidenceChainRequired: true},
    friction: friction ? {fingerprint: friction.fingerprint, effortStatus: friction.effortStatus, customerChangesRequired: friction.customerChangesRequired} : null,
    customerValue: {status: evidenceClass === 'CUSTOMER_CONFIRMED_VALUE' ? 'CUSTOMER_DATA_REQUIRED' : 'NOT_CLAIMED'},
    notes: notes == null ? null : String(notes).slice(0, 2048)
  };
  return {...record, fingerprint: sha256(record)};
}

export function verifyRealWorldExecutionRecord(record) {
  if (!record || record.schema !== REAL_WORLD_EXECUTION_SCHEMA || record.version !== 1 || !record.fingerprint) return false;
  try {
    const unsigned = {...record}; delete unsigned.fingerprint;
    if (!EVIDENCE_CLASSES.has(unsigned.evidenceClass)) return false;
    if (!OUTCOME_STATUSES.has(unsigned.execution?.outcomeStatus)) return false;
    const workflowProof = unsigned.criticalWorkflow?.proof;
    if (!workflowProof || !['PASS','REVIEW'].includes(workflowProof.observationStatus) || !Array.isArray(workflowProof.stepStatuses)) return false;
    const architecture = unsigned.architecture;
    if (architecture != null) {
      if (architecture.schema !== 'witness-architecture-evidence.v1' || architecture.version !== 1) return false;
      for (const field of ['framework','frontendArchitecture','backendArchitecture','runtime','bundler','apiStyle','dataLayer','repositoryShape']) {
        if (!['OBSERVED','INFERRED','UNKNOWN'].includes(architecture[field]?.status)) return false;
        if (!Array.isArray(architecture[field]?.signals)) return false;
      }
    }

    if (unsigned.customerValue?.status === 'CUSTOMER_DATA_REQUIRED' && unsigned.evidenceClass !== 'CUSTOMER_CONFIRMED_VALUE') return false;
    return sha256(unsigned) === record.fingerprint;
  } catch { return false; }
}