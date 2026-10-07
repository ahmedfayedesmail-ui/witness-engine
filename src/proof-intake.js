import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { readAuthorization, validateAuthorization } from './authorization.js';
import { buildApplicationCard, buildProofEngagement } from './proof-engagement.js';
import { buildProofFriction } from './proof-friction.js';
import { normalizeCriticalWorkflows } from './regression-memory.js';

export const CRITICAL_WORKFLOWS_SCHEMA = 'witness-critical-workflows.v1';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}
function sha256(value) { return crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex'); }
function cleanRequired(value, name, max = 512) {
  const normalized = String(value ?? '').trim();
  if (!normalized || normalized.length > max) throw new Error(name + ' is required and must be a bounded string.');
  return normalized;
}
function cleanOptional(value, name, max = 512) {
  if (value == null || String(value).trim() === '') return null;
  const normalized = String(value).trim();
  if (normalized.length > max) throw new Error(name + ' must be a bounded string.');
  return normalized;
}
function assertEnvironmentType(value) {
  const allowed = new Set(['local','development','staging','preview','sandbox','production-readonly']);
  if (!allowed.has(value)) throw new Error('environment must be one of local, development, staging, preview, sandbox, production-readonly.');
  return value;
}
function authorizationModeFor(grant) {
  if (grant?.authorizationType === 'local-repository') return 'customer-owned';
  if (grant?.authorizationType === 'domain-verified') return 'customer-authorized';
  throw new Error('Unsupported authorization grant type for proof intake.');
}
function stableId(prefix, value) { return prefix + '-' + sha256(value).slice(0, 20); }
function writeJson(file, value) { return fs.writeFile(file, JSON.stringify(value, null, 2) + String.fromCharCode(10), {mode: 0o644}); }

export function buildCriticalWorkflowsArtifact({ workflowName, workflowPersona, workflowRoute, workflowAction = null, workflowDestination = null } = {}) {
  const name = cleanRequired(workflowName, 'workflowName');
  const persona = cleanRequired(workflowPersona, 'workflowPersona', 128);
  const route = cleanRequired(workflowRoute, 'workflowRoute', 2048);
  const action = cleanOptional(workflowAction, 'workflowAction', 512);
  const destination = cleanOptional(workflowDestination, 'workflowDestination', 2048);
  const workflowId = stableId('workflow', {workflowName:name, workflowPersona:persona, workflowRoute:route, workflowAction:action, workflowDestination:destination});
  const rawWorkflow = {
    id: workflowId,
    label: name,
    steps: [{
      id: workflowId + '-step-1',
      label: name,
      persona,
      route,
      ...(action ? {action: {text: action, match: 'contains'}} : {}),
      ...(destination ? {expectedDestination: destination, expectedDestinationMode: 'exact'} : {})
    }]
  };
  const workflows = normalizeCriticalWorkflows({workflows:[rawWorkflow]});
  const artifact = {schema: CRITICAL_WORKFLOWS_SCHEMA, version: 1, workflows};
  return {...artifact, fingerprint: sha256(artifact)};
}

export function verifyCriticalWorkflowsArtifact(artifact) {
  if (!artifact || artifact.schema !== CRITICAL_WORKFLOWS_SCHEMA || artifact.version !== 1 || !artifact.fingerprint) return false;
  try {
    const unsigned = {...artifact}; delete unsigned.fingerprint;
    const normalized = normalizeCriticalWorkflows(artifact.workflows);
    if (JSON.stringify(normalized) !== JSON.stringify(unsigned.workflows)) return false;
    return sha256(unsigned) === artifact.fingerprint;
  } catch { return false; }
}

export async function buildProofIntake({
  name, domain, targetUrl, environment, authorizationFile, authorizedBy, authorizationReference,
  workflowName, workflowPersona, workflowRoute, workflowAction = null, workflowDestination = null,
  objective = null, outputDir = './witness-proof-intake'
} = {}) {
  const applicationName = cleanRequired(name, 'name');
  const applicationDomain = cleanRequired(domain, 'domain', 128);
  const url = cleanRequired(targetUrl, 'targetUrl', 2048);
  const env = assertEnvironmentType(cleanRequired(environment, 'environment', 64));
  const grantPath = cleanRequired(authorizationFile, 'authorizationFile', 2048);
  const by = cleanRequired(authorizedBy, 'authorizedBy', 256);
  const scopeReference = cleanRequired(authorizationReference, 'authorizationReference', 256);
  const criticalWorkflowName = cleanRequired(workflowName, 'workflowName');
  const persona = cleanRequired(workflowPersona, 'workflowPersona', 128);
  const route = cleanRequired(workflowRoute, 'workflowRoute', 2048);
  const action = cleanOptional(workflowAction, 'workflowAction', 512);
  const destination = cleanOptional(workflowDestination, 'workflowDestination', 2048);
  const objectiveText = cleanOptional(objective, 'objective', 1024) || 'Measure WITNESS behavior and evidence for the selected critical workflow.';
  let parsedUrl;
  try { parsedUrl = new URL(url); } catch { throw new Error('targetUrl must be a valid http/https URL.'); }
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) throw new Error('targetUrl must use http or https.');
  const grant = await readAuthorization(grantPath);
  const boundRepo = grant.authorizationType === 'local-repository' ? grant.repo?.root : null;
  validateAuthorization(grant, {url, repo: boundRepo, requiredScopes:['read','safe-exploration']});
  const authorizationMode = authorizationModeFor(grant);
  const applicationId = stableId('app', {name:applicationName, domain:applicationDomain, origin:parsedUrl.origin});
  const criticalWorkflows = buildCriticalWorkflowsArtifact({workflowName:criticalWorkflowName, workflowPersona:persona, workflowRoute:route, workflowAction:action, workflowDestination:destination});
  const workflowRef = criticalWorkflows.workflows[0];
  const applicationCard = buildApplicationCard({
    applicationId, name:applicationName, domain:applicationDomain,
    framework:'NOT_MEASURED', frontendArchitecture:'NOT_MEASURED', backendArchitecture:'NOT_MEASURED',
    repositoryShape:'NOT_MEASURED', authenticationModel:'NOT_MEASURED', personas:[persona],
    criticalWorkflows:[{id:workflowRef.id, name:criticalWorkflowName}],
    environment:{type:env, baseUrl:url},
    authorization:{mode:authorizationMode, authorizedBy:by, scopeReference},
    allowedTestScope:{observations:[...new Set(grant.scopes || [])], notes:'Authorization is explicit and scoped; URL visibility is not permission.'},
    forbiddenActions:[], expectedCapabilities:[],
    knownLimitations:['Architecture details remain NOT_MEASURED until WITNESS inspects the repository/target.']
  });
  const engagementId = stableId('pov', {applicationId, applicationFingerprint:applicationCard.fingerprint, criticalWorkflowId:workflowRef.id, objective:objectiveText});
  const engagement = buildProofEngagement({
    engagementId, applicationCard, criticalWorkflowId:workflowRef.id, objective:objectiveText, baseline:{}, witnessRuns:[],
    outcome:{status:'PENDING', customerConfirmed:false, evidenceReferences:[]},
    commercial:{plan:null, priceUsd:null, decision:'PENDING'}
  });
  const friction = buildProofFriction({
    engagement, frictionEvents:[], customerChangesRequired:false, witnessSetupElapsedSeconds:null, effortStatus:'NOT_MEASURED',
    notes:'Setup friction is intentionally NOT_MEASURED at intake. No customer ROI or purchase-readiness conclusion is claimed.'
  });
  const root = path.resolve(outputDir);
  await fs.mkdir(root, {recursive:true});
  const paths = {
    applicationCard:path.join(root,'witness-application-card.v1.json'),
    proofEngagement:path.join(root,'witness-proof-engagement.v1.json'),
    criticalWorkflows:path.join(root,'witness-critical-workflows.v1.json'),
    proofFriction:path.join(root,'witness-proof-friction.v1.json')
  };
  await writeJson(paths.applicationCard, applicationCard);
  await writeJson(paths.proofEngagement, engagement);
  await writeJson(paths.criticalWorkflows, criticalWorkflows);
  await writeJson(paths.proofFriction, friction);
  return {
    outputDir:root,
    applicationCard:{path:paths.applicationCard, fingerprint:applicationCard.fingerprint},
    proofEngagement:{path:paths.proofEngagement, fingerprint:engagement.fingerprint},
    criticalWorkflows:{path:paths.criticalWorkflows, fingerprint:criticalWorkflows.fingerprint},
    proofFriction:{path:paths.proofFriction, fingerprint:friction.fingerprint},
    nextSteps:{authorizationGrant:path.resolve(grantPath), scan:'Run witness scan only after reviewing the generated artifacts; intake does not scan or mutate the target.'}
  };
}