import crypto from 'node:crypto';

export const APPLICATION_CARD_SCHEMA = 'witness-application-card.v1';
export const PROOF_ENGAGEMENT_SCHEMA = 'witness-proof-engagement.v1';

const AUTHORIZATION_MODES = new Set([
  'customer-owned',
  'customer-authorized',
  'public-scope-authorized'
]);
const ENVIRONMENT_TYPES = new Set([
  'local',
  'development',
  'staging',
  'preview',
  'sandbox',
  'production-readonly'
]);
const DECISIONS = new Set(['BUY', 'PILOT', 'NO_VALUE', 'PENDING']);

function assertString(value, name, {max = 512, optional = false} = {}) {
  if (optional && value == null) return;
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new Error(name + ' must be a non-empty bounded string.');
  }
}

function assertArray(value, name, {allowEmpty = false} = {}) {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
    throw new Error(name + ' must be a non-empty array.');
  }
}

function assertObject(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(name + ' must be an object.');
  }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map(key => [key, canonical(value[key])])
    );
  }
  return value;
}

function fingerprint(value) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex');
}

export function buildApplicationCard({
  applicationId,
  name,
  domain,
  framework,
  frontendArchitecture,
  backendArchitecture,
  repositoryShape,
  authenticationModel,
  personas,
  criticalWorkflows,
  environment,
  authorization,
  allowedTestScope,
  forbiddenActions,
  expectedCapabilities = [],
  knownLimitations = []
} = {}) {
  assertString(applicationId, 'applicationId', {max: 128});
  assertString(name, 'name');
  assertString(domain, 'domain');
  assertString(framework, 'framework');
  assertString(frontendArchitecture, 'frontendArchitecture');
  assertString(backendArchitecture, 'backendArchitecture');
  assertString(repositoryShape, 'repositoryShape');
  assertString(authenticationModel, 'authenticationModel');
  assertArray(personas, 'personas');
  assertArray(criticalWorkflows, 'criticalWorkflows');
  assertObject(environment, 'environment');
  assertObject(authorization, 'authorization');
  assertObject(allowedTestScope, 'allowedTestScope');
  assertArray(forbiddenActions, 'forbiddenActions', {allowEmpty: true});
  assertArray(expectedCapabilities, 'expectedCapabilities', {allowEmpty: true});
  assertArray(knownLimitations, 'knownLimitations', {allowEmpty: true});

  assertString(environment.type, 'environment.type');
  if (!ENVIRONMENT_TYPES.has(environment.type)) {
    throw new Error('environment.type is unsupported.');
  }
  assertString(environment.baseUrl, 'environment.baseUrl');
  assertString(authorization.mode, 'authorization.mode');
  if (!AUTHORIZATION_MODES.has(authorization.mode)) {
    throw new Error('authorization.mode is unsupported.');
  }
  assertString(authorization.authorizedBy, 'authorization.authorizedBy');
  assertString(authorization.scopeReference, 'authorization.scopeReference');
  assertArray(allowedTestScope.observations, 'allowedTestScope.observations');

  for (const workflow of criticalWorkflows) {
    assertObject(workflow, 'criticalWorkflow');
    assertString(workflow.id, 'criticalWorkflow.id', {max: 128});
    assertString(workflow.name, 'criticalWorkflow.name');
  }

  const card = {
    schema: APPLICATION_CARD_SCHEMA,
    version: 1,
    applicationId,
    name,
    domain,
    framework,
    frontendArchitecture,
    backendArchitecture,
    repositoryShape,
    authenticationModel,
    personas: [...personas],
    criticalWorkflows: criticalWorkflows.map(workflow => ({...workflow})),
    environment: {
      type: environment.type,
      baseUrl: environment.baseUrl
    },
    authorization: {
      mode: authorization.mode,
      authorizedBy: authorization.authorizedBy,
      scopeReference: authorization.scopeReference
    },
    allowedTestScope: {
      observations: [...allowedTestScope.observations],
      notes: String(allowedTestScope.notes || '')
    },
    forbiddenActions: [...forbiddenActions],
    expectedCapabilities: [...expectedCapabilities],
    knownLimitations: [...knownLimitations]
  };

  return {...card, fingerprint: fingerprint(card)};
}

export function buildProofEngagement({
  engagementId,
  applicationCard,
  criticalWorkflowId,
  objective,
  baseline,
  witnessRuns = [],
  outcome = {},
  commercial = {}
} = {}) {
  assertString(engagementId, 'engagementId', {max: 128});
  assertObject(applicationCard, 'applicationCard');
  if (!verifyApplicationCard(applicationCard)) {
    throw new Error('applicationCard must be a valid witness-application-card.v1 artifact.');
  }
  assertString(criticalWorkflowId, 'criticalWorkflowId', {max: 128});
  assertString(objective, 'objective');
  assertObject(baseline, 'baseline');
  assertArray(witnessRuns, 'witnessRuns', {allowEmpty: true});
  assertObject(outcome, 'outcome');
  assertObject(commercial, 'commercial');

  const workflow = applicationCard.criticalWorkflows.find(item => item.id === criticalWorkflowId);
  if (!workflow) throw new Error('criticalWorkflowId is not present in the application card.');

  const engagement = {
    schema: PROOF_ENGAGEMENT_SCHEMA,
    version: 1,
    engagementId,
    applicationId: applicationCard.applicationId,
    applicationFingerprint: applicationCard.fingerprint,
    criticalWorkflowId,
    objective,
    baseline: {
      investigationMinutes: baseline.investigationMinutes ?? null,
      engineersInvolved: baseline.engineersInvolved ?? null,
      reproducible: baseline.reproducible ?? null,
      evidenceReference: baseline.evidenceReference ?? null
    },
    witnessRuns: witnessRuns.map(run => ({
      runId: run.runId,
      repositoryHead: run.repositoryHead ?? null,
      bundleReference: run.bundleReference ?? null,
      resultStatus: run.resultStatus ?? null,
      repeatOfRunId: run.repeatOfRunId ?? null
    })),
    outcome: {
      status: outcome.status || 'PENDING',
      customerConfirmed: outcome.customerConfirmed === true,
      evidenceReferences: [...(outcome.evidenceReferences || [])],
      valueProofReference: outcome.valueProofReference ?? null
    },
    commercial: {
      plan: commercial.plan ?? null,
      priceUsd: commercial.priceUsd ?? null,
      decision: commercial.decision || 'PENDING'
    }
  };

  if (!DECISIONS.has(engagement.commercial.decision)) {
    throw new Error('commercial.decision is unsupported.');
  }
  if (!DECISIONS.has(engagement.outcome.status)) {
    throw new Error('outcome.status is unsupported.');
  }

  return {...engagement, fingerprint: fingerprint(engagement)};
}

export function verifyApplicationCard(card) {
  if (!card || card.schema !== APPLICATION_CARD_SCHEMA || card.version !== 1 || !card.fingerprint) {
    return false;
  }
  try {
    return fingerprint({...card, fingerprint: undefined}) === card.fingerprint;
  } catch {
    return false;
  }
}

export function verifyProofEngagement(engagement) {
  if (!engagement || engagement.schema !== PROOF_ENGAGEMENT_SCHEMA || engagement.version !== 1 || !engagement.fingerprint) {
    return false;
  }
  if (!verifyApplicationCardShapeReference(engagement)) return false;
  try {
    return fingerprint({...engagement, fingerprint: undefined}) === engagement.fingerprint;
  } catch {
    return false;
  }
}

function verifyApplicationCardShapeReference(engagement) {
  return (
    typeof engagement.applicationId === 'string' &&
    typeof engagement.applicationFingerprint === 'string' &&
    typeof engagement.criticalWorkflowId === 'string' &&
    typeof engagement.objective === 'string'
  );
}
