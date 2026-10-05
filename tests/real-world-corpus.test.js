import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createLocalAuthorization } from '../src/authorization.js';
import { buildApplicationCard, buildProofEngagement } from '../src/proof-engagement.js';
import { buildProofFriction } from '../src/proof-friction.js';
import { buildCriticalWorkflowsArtifact } from '../src/proof-intake.js';
import { buildRealWorldExecutionRecord, verifyRealWorldExecutionRecord } from '../src/real-world-corpus.js';

function keys() { return crypto.generateKeyPairSync('ed25519'); }

test('real-world execution record binds application, authorization, workflow and run', async () => {
  const pair = keys();
  const unsigned = {schema:'witness-authorization.v1',version:1,authorizationType:'domain-verified',target:{origin:'https://example.test',protocol:'https:',hostname:'example.test',port:null},scopes:['read','safe-exploration'],issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+3600_000).toISOString(),proof:{type:'test'}};
  const grant = {...unsigned, fingerprint:crypto.createHash('sha256').update('test').digest('hex')};
  delete grant.fingerprint;
  const applicationCardBase = buildApplicationCard({applicationId:'app-real-world-001',name:'Example',domain:'saas',framework:'NOT_MEASURED',frontendArchitecture:'NOT_MEASURED',backendArchitecture:'NOT_MEASURED',repositoryShape:'NOT_MEASURED',authenticationModel:'NOT_MEASURED',personas:['guest'],criticalWorkflows:[{id:'workflow-1',name:'Open home'}],environment:{type:'staging',baseUrl:'https://example.test'},authorization:{mode:'customer-authorized',authorizedBy:'owner',scopeReference:'AUTH-001'},allowedTestScope:{observations:['read','safe-exploration']},forbiddenActions:[]});
  const engagement=buildProofEngagement({engagementId:'pov-001',applicationCard:applicationCardBase,criticalWorkflowId:'workflow-1',objective:'Measure workflow',baseline:{},witnessRuns:[],outcome:{status:'PENDING'},commercial:{decision:'PENDING'}});
  const workflows=buildCriticalWorkflowsArtifact({workflowName:'Open home',workflowPersona:'guest',workflowRoute:'/'});
  const authGrant={...grant};
  const {publicKey,privateKey}=pair;
  const canonical=value=>value&&typeof value==='object'&&!Array.isArray(value)?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':(Array.isArray(value)?'['+value.map(canonical).join(',')+']':JSON.stringify(value));
  authGrant.signing={algorithm:'Ed25519',publicKey:publicKey.export({type:'spki',format:'pem'}),signature:crypto.sign(null,Buffer.from(canonical(grant)),privateKey).toString('base64url')};
  const record=buildRealWorldExecutionRecord({applicationCard:applicationCardBase,engagement,authorization:authGrant,criticalWorkflows:workflows,criticalWorkflowId:workflows.workflows[0].id,result:{runId:'run-001',repository:{git:{head:'abc'}},summary:{pagesVisited:2,routesDiscovered:1,statesObserved:3,actionsInventoried:4,safeActionsExecuted:1,confirmedFindings:0,blocked:[]},pages:[]}});
  assert.equal(verifyRealWorldExecutionRecord(record),true);
  assert.equal(record.application.fingerprint,applicationCardBase.fingerprint);
  assert.equal(record.execution.outcomeStatus,'MEASURED');
  assert.equal(record.architecture.schema,'witness-architecture-evidence.v1');
  assert.equal(record.architecture.frontendArchitecture.status,'UNKNOWN');
});

test('real-world execution record rejects unsigned or out-of-scope authorization', async () => {
  const card=buildApplicationCard({applicationId:'app-real-world-002',name:'Example',domain:'saas',framework:'NOT_MEASURED',frontendArchitecture:'NOT_MEASURED',backendArchitecture:'NOT_MEASURED',repositoryShape:'NOT_MEASURED',authenticationModel:'NOT_MEASURED',personas:['guest'],criticalWorkflows:[{id:'workflow-1',name:'Open home'}],environment:{type:'staging',baseUrl:'https://example.test'},authorization:{mode:'customer-authorized',authorizedBy:'owner',scopeReference:'AUTH-002'},allowedTestScope:{observations:['read','safe-exploration']},forbiddenActions:[]});
  const engagement=buildProofEngagement({engagementId:'pov-002',applicationCard:card,criticalWorkflowId:'workflow-1',objective:'Measure workflow',baseline:{},witnessRuns:[],outcome:{status:'PENDING'},commercial:{decision:'PENDING'}});
  const workflows=buildCriticalWorkflowsArtifact({workflowName:'Open home',workflowPersona:'guest',workflowRoute:'/'});
  assert.throws(()=>buildRealWorldExecutionRecord({applicationCard:card,engagement,authorization:{authorizationType:'domain-verified',target:{origin:'https://example.test'},scopes:['read','safe-exploration']},criticalWorkflows:workflows,criticalWorkflowId:workflows.workflows[0].id,result:{runId:'run',pages:[]}}),/no valid signature/);
});

test('tampering invalidates the corpus execution record', async () => {
  const pair=keys();
  const unsigned={schema:'witness-authorization.v1',version:1,authorizationType:'domain-verified',target:{origin:'https://example.test',protocol:'https:',hostname:'example.test',port:null},scopes:['read','safe-exploration'],issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+3600_000).toISOString(),proof:{type:'test'}};
  const canonical=value=>value&&typeof value==='object'&&!Array.isArray(value)?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':(Array.isArray(value)?'['+value.map(canonical).join(',')+']':JSON.stringify(value));
  const authorization={...unsigned}; const {publicKey,privateKey}=pair; authorization.fingerprint=crypto.createHash('sha256').update(canonical(unsigned)).digest('hex'); authorization.signing={algorithm:'Ed25519',publicKey:publicKey.export({type:'spki',format:'pem'}),signature:crypto.sign(null,Buffer.from(canonical(authorization)),privateKey).toString('base64url')};
  const card=buildApplicationCard({applicationId:'app-real-world-003',name:'Example',domain:'saas',framework:'NOT_MEASURED',frontendArchitecture:'NOT_MEASURED',backendArchitecture:'NOT_MEASURED',repositoryShape:'NOT_MEASURED',authenticationModel:'NOT_MEASURED',personas:['guest'],criticalWorkflows:[{id:'workflow-1',name:'Open home'}],environment:{type:'staging',baseUrl:'https://example.test'},authorization:{mode:'customer-authorized',authorizedBy:'owner',scopeReference:'AUTH-003'},allowedTestScope:{observations:['read','safe-exploration']},forbiddenActions:[]});
  const engagement=buildProofEngagement({engagementId:'pov-003',applicationCard:card,criticalWorkflowId:'workflow-1',objective:'Measure workflow',baseline:{},witnessRuns:[],outcome:{status:'PENDING'},commercial:{decision:'PENDING'}});
  const workflows=buildCriticalWorkflowsArtifact({workflowName:'Open home',workflowPersona:'guest',workflowRoute:'/'});
  const record=buildRealWorldExecutionRecord({applicationCard:card,engagement,authorization,criticalWorkflows:workflows,criticalWorkflowId:workflows.workflows[0].id,result:{runId:'run',pages:[],summary:{blocked:[]}}});
  record.execution.outcomeStatus='REPEATABLE';
  assert.equal(verifyRealWorldExecutionRecord(record),false);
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
    }
  });
  assert.equal(verifyRealWorldExecutionRecord(record),true);
  assert.equal(record.architecture.backendArchitecture.value,'Express');
});


test('legacy real-world execution records remain verifiable when architecture evidence is absent', () => {
  // Reuse the integrity shape of a minimal record; this models artifacts produced before architecture evidence existed.
  const record = {
    schema:'witness-real-world-execution.v1',
    version:1,
    evidenceClass:'OWNER_CONTROLLED_VALIDATION',
    application:{applicationId:'legacy-app',fingerprint:'legacy-card',environment:{type:'local',baseUrl:'http://127.0.0.1:3000'},targetOrigin:'http://127.0.0.1:3000'},
    authorization:{authorizationType:'local-repository',targetOrigin:'http://127.0.0.1:3000',scopes:['read','safe-exploration'],fingerprint:'legacy-auth'},
    criticalWorkflow:{workflowId:'workflow-legacy'},
    execution:{runId:'legacy-run',repositoryHead:'abc',repeatOfRunId:null,outcomeStatus:'MEASURED',summary:{runId:'legacy-run',repositoryHead:'abc',pagesObserved:1,routesObserved:1,statesObserved:null,actionsInventoried:null,safeActionsExecuted:null,confirmedFindings:null,blockedCount:0}},
    evidence:{bundleReference:'./legacy',evidenceChainRequired:true},
    friction:null,
    customerValue:{status:'NOT_CLAIMED'},
    notes:null
  };
  const unsigned={...record};
  const canonical=value=>value&&typeof value==='object'&&!Array.isArray(value)?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':(Array.isArray(value)?'['+value.map(canonical).join(',')+']':JSON.stringify(value));
  record.fingerprint=crypto.createHash('sha256').update(canonical(unsigned)).digest('hex');
  assert.equal(verifyRealWorldExecutionRecord(record),true);
});
