import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createLocalAuthorization } from '../src/authorization.js';
import { buildApplicationCard, buildProofEngagement } from '../src/proof-engagement.js';
import { buildProofFriction } from '../src/proof-friction.js';
import { buildCriticalWorkflowsArtifact } from '../src/proof-intake.js';
import { buildRealWorldExecutionRecord, verifyRealWorldExecutionRecord } from '../src/real-world-corpus.js';

function keys() { return crypto.generateKeyPairSync('ed25519'); }

function workflowFixture() {
  return {
    workflows: [{
      id: 'workflow-1',
      label: 'Open home',
      steps: [{id: 'workflow-1-step-1', label: 'Open home', persona: 'guest', route: '/'}]
    }]
  };
}

function workflowProofForRun(runId='run') {
  return {
    schema:'witness-critical-workflow-proof.v1',
    source:{runId,repositoryHead:'abc'},
    workflow:[{id:'workflow-1',label:'Open home',steps:[{id:'step-1',label:'Open home',persona:'guest',route:'/'}]}],
    observation:{schema:'witness-critical-workflow-observation.v1',status:'PASS',steps:[{stepId:'step-1',status:'EXPECTED'}]},
    publisherSignature:{schema:'witness-critical-workflow-signature.v1',algorithm:'Ed25519',kid:'test',signature:'A'.repeat(86)}
  };
}

test('real-world execution record binds application, authorization, workflow and run', async () => {
  const pair = keys();
  const unsigned = {schema:'witness-authorization.v1',version:1,authorizationType:'domain-verified',target:{origin:'https://example.test',protocol:'https:',hostname:'example.test',port:null},scopes:['read','safe-exploration'],issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+3600_000).toISOString(),proof:{type:'test'}};
  const grant = {...unsigned, fingerprint:crypto.createHash('sha256').update('test').digest('hex')};
  delete grant.fingerprint;
  const applicationCardBase = buildApplicationCard({applicationId:'app-real-world-001',name:'Example',domain:'saas',framework:'NOT_MEASURED',frontendArchitecture:'NOT_MEASURED',backendArchitecture:'NOT_MEASURED',repositoryShape:'NOT_MEASURED',authenticationModel:'NOT_MEASURED',personas:['guest'],criticalWorkflows:[{id:'workflow-1',name:'Open home'}],environment:{type:'staging',baseUrl:'https://example.test'},authorization:{mode:'customer-authorized',authorizedBy:'owner',scopeReference:'AUTH-001'},allowedTestScope:{observations:['read','safe-exploration']},forbiddenActions:[]});
  const engagement=buildProofEngagement({engagementId:'pov-001',applicationCard:applicationCardBase,criticalWorkflowId:'workflow-1',objective:'Measure workflow',baseline:{},witnessRuns:[],outcome:{status:'PENDING'},commercial:{decision:'PENDING'}});
  const workflows=workflowFixture();
  const authGrant={...grant};
  const {publicKey,privateKey}=pair;
  const canonical=value=>value&&typeof value==='object'&&!Array.isArray(value)?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':(Array.isArray(value)?'['+value.map(canonical).join(',')+']':JSON.stringify(value));
  authGrant.signing={algorithm:'Ed25519',publicKey:publicKey.export({type:'spki',format:'pem'}),signature:crypto.sign(null,Buffer.from(canonical(grant)),privateKey).toString('base64url')};
  const record=buildRealWorldExecutionRecord({applicationCard:applicationCardBase,engagement,authorization:authGrant,criticalWorkflows:workflows,criticalWorkflowId:workflows.workflows[0].id,result:{runId:'run-001',repository:{git:{head:'abc'}},summary:{pagesVisited:2,routesDiscovered:1,statesObserved:3,actionsInventoried:4,safeActionsExecuted:1,confirmedFindings:0,blocked:[]},pages:[]},workflowProof:workflowProofForRun('run-001')});
  assert.equal(verifyRealWorldExecutionRecord(record),true);
  assert.equal(record.application.fingerprint,applicationCardBase.fingerprint);
  assert.equal(record.execution.outcomeStatus,'MEASURED');
});

test('real-world execution record rejects unsigned or out-of-scope authorization', async () => {
  const card=buildApplicationCard({applicationId:'app-real-world-002',name:'Example',domain:'saas',framework:'NOT_MEASURED',frontendArchitecture:'NOT_MEASURED',backendArchitecture:'NOT_MEASURED',repositoryShape:'NOT_MEASURED',authenticationModel:'NOT_MEASURED',personas:['guest'],criticalWorkflows:[{id:'workflow-1',name:'Open home'}],environment:{type:'staging',baseUrl:'https://example.test'},authorization:{mode:'customer-authorized',authorizedBy:'owner',scopeReference:'AUTH-002'},allowedTestScope:{observations:['read','safe-exploration']},forbiddenActions:[]});
  const engagement=buildProofEngagement({engagementId:'pov-002',applicationCard:card,criticalWorkflowId:'workflow-1',objective:'Measure workflow',baseline:{},witnessRuns:[],outcome:{status:'PENDING'},commercial:{decision:'PENDING'}});
  const workflows=workflowFixture();
  assert.throws(()=>buildRealWorldExecutionRecord({applicationCard:card,engagement,authorization:{authorizationType:'domain-verified',target:{origin:'https://example.test'},scopes:['read','safe-exploration']},criticalWorkflows:workflows,criticalWorkflowId:workflows.workflows[0].id,result:{runId:'run',pages:[]}}),/no valid signature/);
});

test('tampering invalidates the corpus execution record', async () => {
  const pair=keys();
  const unsigned={schema:'witness-authorization.v1',version:1,authorizationType:'domain-verified',target:{origin:'https://example.test',protocol:'https:',hostname:'example.test',port:null},scopes:['read','safe-exploration'],issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+3600_000).toISOString(),proof:{type:'test'}};
  const canonical=value=>value&&typeof value==='object'&&!Array.isArray(value)?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':(Array.isArray(value)?'['+value.map(canonical).join(',')+']':JSON.stringify(value));
  const authorization={...unsigned}; const {publicKey,privateKey}=pair; authorization.fingerprint=crypto.createHash('sha256').update(canonical(unsigned)).digest('hex'); authorization.signing={algorithm:'Ed25519',publicKey:publicKey.export({type:'spki',format:'pem'}),signature:crypto.sign(null,Buffer.from(canonical(authorization)),privateKey).toString('base64url')};
  const card=buildApplicationCard({applicationId:'app-real-world-003',name:'Example',domain:'saas',framework:'NOT_MEASURED',frontendArchitecture:'NOT_MEASURED',backendArchitecture:'NOT_MEASURED',repositoryShape:'NOT_MEASURED',authenticationModel:'NOT_MEASURED',personas:['guest'],criticalWorkflows:[{id:'workflow-1',name:'Open home'}],environment:{type:'staging',baseUrl:'https://example.test'},authorization:{mode:'customer-authorized',authorizedBy:'owner',scopeReference:'AUTH-003'},allowedTestScope:{observations:['read','safe-exploration']},forbiddenActions:[]});
  const engagement=buildProofEngagement({engagementId:'pov-003',applicationCard:card,criticalWorkflowId:'workflow-1',objective:'Measure workflow',baseline:{},witnessRuns:[],outcome:{status:'PENDING'},commercial:{decision:'PENDING'}});
  const workflows=workflowFixture();
  const record=buildRealWorldExecutionRecord({applicationCard:card,engagement,authorization,criticalWorkflows:workflows,criticalWorkflowId:workflows.workflows[0].id,result:{runId:'run',pages:[],summary:{blocked:[]}},workflowProof:workflowProofForRun('run')});
  record.execution.outcomeStatus='REPEATABLE';
  assert.equal(verifyRealWorldExecutionRecord(record),false);
});

function workflowProofFor({status='PASS', stepStatus='EXPECTED'}={}) {
  return {
    schema:'witness-critical-workflow-proof.v1',
    generatedAt:new Date().toISOString(),
    source:{runId:'run-workflow',repositoryHead:'abc'},
    policy:{sha256:'policy',workflowCount:1,stepCount:1},
    workflow:[{id:'workflow-1',label:'Open home',steps:[{id:'step-1',label:'Open home',persona:'guest',route:'/'}]}],
    observation:{
      schema:'witness-critical-workflow-observation.v1',
      status,
      steps:[{stepId:'step-1',status:stepStatus}]
    },
    publisherSignature:{
      schema:'witness-critical-workflow-signature.v1',
      algorithm:'Ed25519',
      kid:'test',
      signature:'A'.repeat(86)
    }
  };
}

test('critical workflow evidence maps EXPECTED, DEVIATION and NOT_OBSERVED explicitly', () => {
  const pair=keys();
  const unsigned={schema:'witness-authorization.v1',version:1,authorizationType:'domain-verified',target:{origin:'https://example.test',protocol:'https:',hostname:'example.test',port:null},scopes:['read','safe-exploration'],issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+3600_000).toISOString(),proof:{type:'test'}};
  const canonical=value=>value&&typeof value==='object'&&!Array.isArray(value)?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':(Array.isArray(value)?'['+value.map(canonical).join(',')+']':JSON.stringify(value));
  const authorization={...unsigned};
  const {publicKey,privateKey}=pair;
  authorization.fingerprint=crypto.createHash('sha256').update(canonical(unsigned)).digest('hex');
  authorization.signing={algorithm:'Ed25519',publicKey:publicKey.export({type:'spki',format:'pem'}),signature:crypto.sign(null,Buffer.from(canonical(authorization)),privateKey).toString('base64url')};

  const card=buildApplicationCard({applicationId:'app-workflow-outcome',name:'Example',domain:'saas',framework:'NOT_MEASURED',frontendArchitecture:'NOT_MEASURED',backendArchitecture:'NOT_MEASURED',repositoryShape:'NOT_MEASURED',authenticationModel:'NOT_MEASURED',personas:['guest'],criticalWorkflows:[{id:'workflow-1',name:'Open home'}],environment:{type:'staging',baseUrl:'https://example.test'},authorization:{mode:'customer-authorized',authorizedBy:'owner',scopeReference:'AUTH-W'},allowedTestScope:{observations:['read','safe-exploration']},forbiddenActions:[]});
  const engagement=buildProofEngagement({engagementId:'pov-workflow-outcome',applicationCard:card,criticalWorkflowId:'workflow-1',objective:'Workflow evidence mapping',baseline:{},witnessRuns:[],outcome:{status:'PENDING'},commercial:{decision:'PENDING'}});
  const workflows=workflowFixture();

  const measured=buildRealWorldExecutionRecord({applicationCard:card,engagement,authorization,criticalWorkflows:workflows,criticalWorkflowId:'workflow-1',result:{runId:'run-workflow',repository:{git:{head:'abc'}},summary:{blocked:[]},pages:[]},workflowProof:workflowProofFor()});
  assert.equal(measured.execution.outcomeStatus,'MEASURED');
  assert.equal(measured.criticalWorkflow.proof.observationStatus,'PASS');

  const deviation=buildRealWorldExecutionRecord({applicationCard:card,engagement,authorization,criticalWorkflows:workflows,criticalWorkflowId:'workflow-1',result:{runId:'run-workflow',repository:{git:{head:'abc'}},summary:{blocked:[]},pages:[]},workflowProof:workflowProofFor({status:'REVIEW',stepStatus:'DEVIATION'})});
  assert.equal(deviation.execution.outcomeStatus,'DEVIATION');

  const unknown=buildRealWorldExecutionRecord({applicationCard:card,engagement,authorization,criticalWorkflows:workflows,criticalWorkflowId:'workflow-1',result:{runId:'run-workflow',repository:{git:{head:'abc'}},summary:{blocked:[]},pages:[]},workflowProof:workflowProofFor({status:'REVIEW',stepStatus:'NOT_OBSERVED'})});
  assert.equal(unknown.execution.outcomeStatus,'UNKNOWN');
});

test('critical workflow proof must match the execution run and selected workflow', () => {
  const pair=keys();
  const unsigned={schema:'witness-authorization.v1',version:1,authorizationType:'domain-verified',target:{origin:'https://example.test',protocol:'https:',hostname:'example.test',port:null},scopes:['read','safe-exploration'],issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+3600_000).toISOString(),proof:{type:'test'}};
  const canonical=value=>value&&typeof value==='object'&&!Array.isArray(value)?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':(Array.isArray(value)?'['+value.map(canonical).join(',')+']':JSON.stringify(value));
  const {publicKey,privateKey}=pair;
  const authorization={...unsigned};
  authorization.fingerprint=crypto.createHash('sha256').update(canonical(unsigned)).digest('hex');
  authorization.signing={algorithm:'Ed25519',publicKey:publicKey.export({type:'spki',format:'pem'}),signature:crypto.sign(null,Buffer.from(canonical(authorization)),privateKey).toString('base64url')};
  const card=buildApplicationCard({applicationId:'app-workflow-binding',name:'Example',domain:'saas',framework:'NOT_MEASURED',frontendArchitecture:'NOT_MEASURED',backendArchitecture:'NOT_MEASURED',repositoryShape:'NOT_MEASURED',authenticationModel:'NOT_MEASURED',personas:['guest'],criticalWorkflows:[{id:'workflow-1',name:'Open home'}],environment:{type:'staging',baseUrl:'https://example.test'},authorization:{mode:'customer-authorized',authorizedBy:'owner',scopeReference:'AUTH-WB'},allowedTestScope:{observations:['read','safe-exploration']},forbiddenActions:[]});
  const engagement=buildProofEngagement({engagementId:'pov-workflow-binding',applicationCard:card,criticalWorkflowId:'workflow-1',objective:'Workflow evidence mapping',baseline:{},witnessRuns:[],outcome:{status:'PENDING'},commercial:{decision:'PENDING'}});
  const workflows=workflowFixture();
  assert.throws(()=>buildRealWorldExecutionRecord({applicationCard:card,engagement,authorization,criticalWorkflows:workflows,criticalWorkflowId:'workflow-1',result:{runId:'different',repository:{git:{head:'abc'}},summary:{blocked:[]},pages:[]},workflowProof:workflowProofFor()}),/does not match result\.runId/);
});


test('real-world execution record requires critical workflow proof', () => {
  const pair=keys();
  const unsigned={schema:'witness-authorization.v1',version:1,authorizationType:'domain-verified',target:{origin:'https://example.test',protocol:'https:',hostname:'example.test',port:null},scopes:['read','safe-exploration'],issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+3600_000).toISOString(),proof:{type:'test'}};
  const canonical=value=>value&&typeof value==='object'&&!Array.isArray(value)?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':(Array.isArray(value)?'['+value.map(canonical).join(',')+']':JSON.stringify(value));
  const {publicKey,privateKey}=pair;
  const authorization={...unsigned};
  authorization.fingerprint=crypto.createHash('sha256').update(canonical(unsigned)).digest('hex');
  authorization.signing={algorithm:'Ed25519',publicKey:publicKey.export({type:'spki',format:'pem'}),signature:crypto.sign(null,Buffer.from(canonical(authorization)),privateKey).toString('base64url')};
  const card=buildApplicationCard({applicationId:'app-workflow-required',name:'Example',domain:'saas',framework:'NOT_MEASURED',frontendArchitecture:'NOT_MEASURED',backendArchitecture:'NOT_MEASURED',repositoryShape:'NOT_MEASURED',authenticationModel:'NOT_MEASURED',personas:['guest'],criticalWorkflows:[{id:'workflow-1',name:'Open home'}],environment:{type:'staging',baseUrl:'https://example.test'},authorization:{mode:'customer-authorized',authorizedBy:'owner',scopeReference:'AUTH-REQ'},allowedTestScope:{observations:['read','safe-exploration']},forbiddenActions:[]});
  const engagement=buildProofEngagement({engagementId:'pov-workflow-required',applicationCard:card,criticalWorkflowId:'workflow-1',objective:'Workflow evidence',baseline:{},witnessRuns:[],outcome:{status:'PENDING'},commercial:{decision:'PENDING'}});
  const workflows=workflowFixture();
  assert.throws(()=>buildRealWorldExecutionRecord({applicationCard:card,engagement,authorization,criticalWorkflows:workflows,criticalWorkflowId:'workflow-1',result:{runId:'run-required',repository:{git:{head:'abc'}},summary:{blocked:[]},pages:[]}}),/workflowProof is required/);
});


test('execution-record verifier rejects a record whose critical workflow proof is removed', () => {
  const pair=keys();
  const unsigned={schema:'witness-authorization.v1',version:1,authorizationType:'domain-verified',target:{origin:'https://example.test',protocol:'https:',hostname:'example.test',port:null},scopes:['read','safe-exploration'],issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+3600_000).toISOString(),proof:{type:'test'}};
  const canonical=value=>value&&typeof value==='object'&&!Array.isArray(value)?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':(Array.isArray(value)?'['+value.map(canonical).join(',')+']':JSON.stringify(value));
  const {publicKey,privateKey}=pair;
  const authorization={...unsigned};
  authorization.fingerprint=crypto.createHash('sha256').update(canonical(unsigned)).digest('hex');
  authorization.signing={algorithm:'Ed25519',publicKey:publicKey.export({type:'spki',format:'pem'}),signature:crypto.sign(null,Buffer.from(canonical(authorization)),privateKey).toString('base64url')};
  const card=buildApplicationCard({applicationId:'app-verifier-proof-required',name:'Example',domain:'saas',framework:'NOT_MEASURED',frontendArchitecture:'NOT_MEASURED',backendArchitecture:'NOT_MEASURED',repositoryShape:'NOT_MEASURED',authenticationModel:'NOT_MEASURED',personas:['guest'],criticalWorkflows:[{id:'workflow-1',name:'Open home'}],environment:{type:'staging',baseUrl:'https://example.test'},authorization:{mode:'customer-authorized',authorizedBy:'owner',scopeReference:'AUTH-V'},allowedTestScope:{observations:['read','safe-exploration']},forbiddenActions:[]});
  const engagement=buildProofEngagement({engagementId:'pov-verifier-proof-required',applicationCard:card,criticalWorkflowId:'workflow-1',objective:'Verifier proof binding',baseline:{},witnessRuns:[],outcome:{status:'PENDING'},commercial:{decision:'PENDING'}});
  const workflows=workflowFixture();
  const workflowProof=workflowProofForRun('run-verifier-proof-required');
  const record=buildRealWorldExecutionRecord({applicationCard:card,engagement,authorization,criticalWorkflows:workflows,criticalWorkflowId:'workflow-1',result:{runId:'run-verifier-proof-required',repository:{git:{head:'abc'}},summary:{blocked:[]},pages:[]},workflowProof});
  assert.equal(verifyRealWorldExecutionRecord(record),true);
  const unsignedRecord={...record,criticalWorkflow:{...record.criticalWorkflow,proof:null}};
  unsignedRecord.fingerprint=crypto.createHash('sha256').update(canonical(unsignedRecord)).digest('hex');
  assert.equal(verifyRealWorldExecutionRecord(unsignedRecord),false);
});

test('real-world execution preserves measured architecture evidence from the repository inspector', async () => {
  const pair = keys();
  const unsigned = {schema:'witness-authorization.v1',version:1,authorizationType:'domain-verified',target:{origin:'https://example.test',protocol:'https:',hostname:'example.test',port:null},scopes:['read','safe-exploration'],issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+3600_000).toISOString(),proof:{type:'test'}};
  const canonical=value=>value&&typeof value==='object'&&!Array.isArray(value)?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':(Array.isArray(value)?'['+value.map(canonical).join(',')+']':JSON.stringify(value));
  const authorization={...unsigned};
  const {publicKey,privateKey}=pair;
  authorization.fingerprint=crypto.createHash('sha256').update(canonical(unsigned)).digest('hex');
  authorization.signing={algorithm:'Ed25519',publicKey:publicKey.export({type:'spki',format:'pem'}),signature:crypto.sign(null,Buffer.from(canonical(authorization)),privateKey).toString('base64url')};
  const card=buildApplicationCard({applicationId:'app-real-world-architecture',name:'Example',domain:'saas',framework:'NOT_MEASURED',frontendArchitecture:'NOT_MEASURED',backendArchitecture:'NOT_MEASURED',repositoryShape:'NOT_MEASURED',authenticationModel:'NOT_MEASURED',personas:['guest'],criticalWorkflows:[{id:'workflow-1',name:'Open home'}],environment:{type:'staging',baseUrl:'https://example.test'},authorization:{mode:'customer-authorized',authorizedBy:'owner',scopeReference:'AUTH-ARCH'},allowedTestScope:{observations:['read','safe-exploration']},forbiddenActions:[]});
  const engagement=buildProofEngagement({engagementId:'pov-real-world-architecture',applicationCard:card,criticalWorkflowId:'workflow-1',objective:'Measure workflow',baseline:{},witnessRuns:[],outcome:{status:'PENDING'},commercial:{decision:'PENDING'}});
  const workflows=buildCriticalWorkflowsArtifact({workflowName:'Open home',workflowPersona:'guest',workflowRoute:'/'});
  const record=buildRealWorldExecutionRecord({
    applicationCard:card,engagement,authorization,criticalWorkflows:workflows,criticalWorkflowId:workflows.workflows[0].id,
    result:{
      runId:'run-architecture',
      repository:{
        git:{head:'abc'},
        architectureEvidence:{
          schema:'witness-architecture-evidence.v1',
          version:1,
          framework:{status:'INFERRED',value:'Angular',signals:['package.json dependency @angular/core']},
          frontendArchitecture:{status:'INFERRED',value:'Angular',signals:['package.json dependency @angular/core']},
          backendArchitecture:{status:'INFERRED',value:'Express',signals:['package.json dependency express']},
          runtime:{status:'OBSERVED',value:'Node.js',signals:['package.json engines.node=>=24']},
          bundler:{status:'INFERRED',value:'Angular CLI',signals:['package.json dependency @angular/cli']},
          apiStyle:{status:'INFERRED',value:'REST-like',signals:['package.json dependency express/fastify/koa']},
          dataLayer:{status:'UNKNOWN',value:null,signals:[]},
          repositoryShape:{status:'INFERRED',value:'single-package repository',signals:['package.json has no workspace declaration']},
          source:{manifestPath:'package.json',available:true}
        }
      },
      summary:{blocked:[]},
      pages:[]
    },
    workflowProof:{...workflowProofForRun('run-architecture'),workflow:[{...workflowProofForRun('run-architecture').workflow[0],id:workflows.workflows[0].id}]}
  });
  assert.equal(verifyRealWorldExecutionRecord(record),true);
  assert.equal(record.architecture.backendArchitecture.value,'Express');
});


test('real-world execution rejects a local authorization when repository evidence is different', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { createLocalAuthorization } = await import('../src/authorization.js');
  const { buildApplicationCard, buildProofEngagement } = await import('../src/proof-engagement.js');
  const { buildCriticalWorkflowsArtifact } = await import('../src/proof-intake.js');
  const { buildRealWorldExecutionRecord } = await import('../src/real-world-corpus.js');

  const exec = promisify(execFile);
  const repoA = await fs.mkdtemp(path.join(os.tmpdir(),'witness-real-repo-a-'));
  const repoB = await fs.mkdtemp(path.join(os.tmpdir(),'witness-real-repo-b-'));
  await exec('git',['init','-q'],{cwd:repoA});
  await exec('git',['init','-q'],{cwd:repoB});

  const authorization = await createLocalAuthorization({
    url:'http://127.0.0.1:39002',
    repo:repoA
  });
  const workflows = buildCriticalWorkflowsArtifact({
    workflowName:'Open home',
    workflowPersona:'guest',
    workflowRoute:'/'
  });
  const workflow = workflows.workflows[0];
  const card = buildApplicationCard({
    applicationId:'app-real-world-binding-001',
    name:'Real Binding Fixture',
    domain:'test',
    framework:'NOT_MEASURED',
    frontendArchitecture:'NOT_MEASURED',
    backendArchitecture:'NOT_MEASURED',
    repositoryShape:'NOT_MEASURED',
    authenticationModel:'NOT_MEASURED',
    personas:['guest'],
    criticalWorkflows:[{id:workflow.id,name:'Open home'}],
    environment:{type:'local',baseUrl:'http://127.0.0.1:39002'},
    authorization:{mode:'customer-owned',authorizedBy:'test-owner',scopeReference:'REAL-AUTH-001'},
    allowedTestScope:{observations:['read','safe-exploration']},
    forbiddenActions:[],
    expectedCapabilities:[],
    knownLimitations:[]
  });
  const engagement = buildProofEngagement({
    engagementId:'pov-real-world-binding-001',
    applicationCard:card,
    criticalWorkflowId:workflow.id,
    objective:'Verify final evidence repository binding.',
    baseline:{},
    witnessRuns:[],
    outcome:{status:'PENDING'},
    commercial:{decision:'PENDING'}
  });
  const result = {
    runId:'run-real-world-binding-001',
    repository:{root:repoB,git:{head:'abc'}},
    pages:[],
    summary:{blocked:[],pagesVisited:0,routesDiscovered:0,statesObserved:0,actionsInventoried:0,safeActionsExecuted:0,confirmedFindings:0},
    output:'./runs/real-binding-test'
  };
  const workflowProof = {
    schema:'witness-critical-workflow-proof.v1',
    source:{runId:result.runId},
    workflow:[{id:workflow.id,label:'Open home',steps:[]}],
    observation:{status:'PASS',steps:[]},
    publisherSignature:{signature:'A'.repeat(86)}
  };

  assert.throws(
    () => buildRealWorldExecutionRecord({
      applicationCard:card,
      engagement,
      authorization,
      criticalWorkflows:workflows,
      criticalWorkflowId:workflow.id,
      result,
      workflowProof
    }),
    /repository does not match/
  );
});
