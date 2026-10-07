import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildApplicationCard, buildProofEngagement } from '../src/proof-engagement.js';
import { buildCriticalWorkflowsArtifact } from '../src/proof-intake.js';
import { prepareProofExecution, assertAuthenticatedProofEvidence, buildProofExecutionRecord, serializeProofExecutionRecord, PROOF_EXECUTION_SCHEMA } from '../src/proof-execution.js';

function keys() { return crypto.generateKeyPairSync('ed25519'); }

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function signedGrant({origin='https://example.test', scopes=['read','safe-exploration']}={}) {
  const {publicKey, privateKey} = keys();
  const grant = {
    schema:'witness-authorization.v1',
    version:1,
    authorizationType:'domain-verified',
    target:{origin, protocol:'https:', hostname:new URL(origin).hostname, port:null},
    scopes,
    issuedAt:new Date().toISOString(),
    expiresAt:new Date(Date.now()+3600_000).toISOString(),
    proof:{type:'https-file', url:origin+'/.well-known/witness-verification.txt'}
  };
  grant.fingerprint=crypto.createHash('sha256').update(canonical(grant)).digest('hex');
  grant.signing={
    algorithm:'Ed25519',
    publicKey:publicKey.export({type:'spki',format:'pem'}),
    signature:crypto.sign(null,Buffer.from(canonical(grant)),privateKey).toString('base64url')
  };
  return grant;
}


function workflowProofFor(runId='run-001', workflowId='workflow-1') {
  return {
    schema:'witness-critical-workflow-proof.v1',
    source:{runId,repositoryHead:'abc'},
    workflow:[{id:workflowId,label:'Open home',steps:[{id:workflowId+'-step-1',label:'Open home',persona:'guest',route:'/'}]}],
    observation:{schema:'witness-critical-workflow-observation.v1',status:'PASS',steps:[{stepId:workflowId+'-step-1',status:'EXPECTED'}]},
    publisherSignature:{schema:'witness-critical-workflow-signature.v1',algorithm:'Ed25519',kid:'test',signature:'A'.repeat(86)}
  };
}

function fixtures() {
  const criticalWorkflows=buildCriticalWorkflowsArtifact({
    workflowName:'Open home',
    workflowPersona:'guest',
    workflowRoute:'/'
  });
  const workflow=criticalWorkflows.workflows[0];
  const applicationCard=buildApplicationCard({
    applicationId:'app-proof-exec-001',
    name:'Example',
    domain:'saas',
    framework:'NOT_MEASURED',
    frontendArchitecture:'NOT_MEASURED',
    backendArchitecture:'NOT_MEASURED',
    repositoryShape:'NOT_MEASURED',
    authenticationModel:'NOT_MEASURED',
    personas:['guest'],
    criticalWorkflows:[{id:workflow.id,name:'Open home'}],
    environment:{type:'staging',baseUrl:'https://example.test'},
    authorization:{mode:'customer-authorized',authorizedBy:'owner',scopeReference:'AUTH-001'},
    allowedTestScope:{observations:['read','safe-exploration']},
    forbiddenActions:[]
  });
  const engagement=buildProofEngagement({
    engagementId:'pov-proof-exec-001',
    applicationCard,
    criticalWorkflowId:workflow.id,
    objective:'Measure workflow',
    baseline:{},
    witnessRuns:[],
    outcome:{status:'PENDING'},
    commercial:{decision:'PENDING'}
  });
  return {applicationCard,engagement,criticalWorkflows};
}

test('proof execution plan binds all intake artifacts and enables safe workflow execution', () => {
  const {applicationCard,engagement,criticalWorkflows}=fixtures();
  const plan=prepareProofExecution({
    applicationCard,
    engagement,
    authorization:signedGrant(),
    criticalWorkflows,
    outputDir:'./proof-run'
  });
  assert.equal(plan.schema,PROOF_EXECUTION_SCHEMA);
  assert.equal(plan.criticalWorkflowId,engagement.criticalWorkflowId);
  assert.equal(plan.authorization.scopes.includes('safe-exploration'),true);
});

test('proof execution rejects wrong origin or missing scope before browser execution', () => {
  const {applicationCard,engagement,criticalWorkflows}=fixtures();
  assert.throws(()=>prepareProofExecution({
    applicationCard,engagement,
    authorization:signedGrant({scopes:['read']}),
    criticalWorkflows,outputDir:'./proof-run'
  }),/missing scope/);
  assert.throws(()=>prepareProofExecution({
    applicationCard,engagement,
    authorization:signedGrant({origin:'https://other.example'}),
    criticalWorkflows,outputDir:'./proof-run'
  }),/Authorization is scoped/);
});

test('proof execution rejects workflow mismatch', () => {
  const {applicationCard,engagement}=fixtures();
  const other=buildCriticalWorkflowsArtifact({workflowName:'Other',workflowPersona:'guest',workflowRoute:'/other'});
  assert.throws(()=>prepareProofExecution({
    applicationCard,engagement,authorization:signedGrant(),
    criticalWorkflows:other,outputDir:'./proof-run'
  }),/does not match the proof engagement/);
});

test('proof execution record serializer emits parseable JSON with a real trailing newline', () => {
  const payload={schema:PROOF_EXECUTION_SCHEMA,version:1,fingerprint:'abc',execution:{runId:'run-serializer'}};
  const serialized=serializeProofExecutionRecord(payload);
  assert.equal(serialized.endsWith('\n'),true);
  assert.deepEqual(JSON.parse(serialized),payload);
  assert.equal(serialized.endsWith('\\n'),false);
});

test('proof execution record binds the generated run to the execution output directory', () => {
  const {applicationCard,engagement,criticalWorkflows}=fixtures();
  const authorization=signedGrant();
  const plan=prepareProofExecution({
    applicationCard,engagement,authorization,criticalWorkflows,
    outputDir:'./proof-run-001'
  });
  const record=buildProofExecutionRecord({
    plan,applicationCard,engagement,authorization,criticalWorkflows,
    result:{runId:'run-001',repository:{git:{head:'abc'}},summary:{blocked:[]},pages:[]},
    workflowProof:workflowProofFor('run-001', criticalWorkflows.workflows[0].id)
  });
  assert.equal(record.execution.runId,'run-001');
  assert.equal(record.evidence.bundleReference,'./proof-run-001');
  assert.equal(record.criticalWorkflow.workflowId,engagement.criticalWorkflowId);
});


test('proof execution record requires a signed critical workflow proof', () => {
  const {applicationCard,engagement,criticalWorkflows}=fixtures();
  const authorization=signedGrant();
  const plan=prepareProofExecution({applicationCard,engagement,authorization,criticalWorkflows,outputDir:'./proof-run-required-proof'});
  assert.throws(()=>buildProofExecutionRecord({
    plan,applicationCard,engagement,authorization,criticalWorkflows,
    result:{runId:'run-required-proof',repository:{git:{head:'abc'}},summary:{blocked:[]},pages:[]}
  }),/workflowProof is required/);
});


test('proof execution enforces local authorization repository scope', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { createLocalAuthorization } = await import('../src/authorization.js');
  const exec = promisify(execFile);

  const repoA = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-proof-repo-a-'));
  const repoB = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-proof-repo-b-'));
  await exec('git', ['init', '-q'], {cwd: repoA});
  await exec('git', ['init', '-q'], {cwd: repoB});

  const authorization = await createLocalAuthorization({
    url:'http://127.0.0.1:39001',
    repo:repoA,
    ttlHours:1
  });

  const criticalWorkflows = buildCriticalWorkflowsArtifact({
    workflowName:'Open home',
    workflowPersona:'guest',
    workflowRoute:'/'
  });
  const workflow = criticalWorkflows.workflows[0];

  const applicationCard = buildApplicationCard({
    applicationId:'app-proof-local-binding-001',
    name:'Local Binding Fixture',
    domain:'test',
    framework:'NOT_MEASURED',
    frontendArchitecture:'NOT_MEASURED',
    backendArchitecture:'NOT_MEASURED',
    repositoryShape:'NOT_MEASURED',
    authenticationModel:'NOT_MEASURED',
    personas:['guest'],
    criticalWorkflows:[{id:workflow.id,name:'Open home'}],
    environment:{type:'local',baseUrl:'http://127.0.0.1:39001'},
    authorization:{mode:'customer-owned',authorizedBy:'test-owner',scopeReference:'LOCAL-AUTH-001'},
    allowedTestScope:{observations:['read','safe-exploration']},
    forbiddenActions:[],
    expectedCapabilities:[],
    knownLimitations:[]
  });
  const engagement = buildProofEngagement({
    engagementId:'pov-proof-local-binding-001',
    applicationCard,
    criticalWorkflowId:workflow.id,
    objective:'Verify local authorization is bound to the exact repository.',
    baseline:{},
    witnessRuns:[],
    outcome:{status:'PENDING'},
    commercial:{decision:'PENDING'}
  });

  assert.throws(
    () => prepareProofExecution({
      applicationCard,
      engagement,
      authorization,
      criticalWorkflows,
      outputDir:'./runs/test',
      repoPath:repoB
    }),
    /bound to repository/
  );

  const validPlan = prepareProofExecution({
    applicationCard,
    engagement,
    authorization,
    criticalWorkflows,
    outputDir:'./runs/test',
    repoPath:repoA
  });
  assert.equal(validPlan.schema, PROOF_EXECUTION_SCHEMA);
});
