import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROOF_FRICTION_SCHEMA,
  buildProofFriction,
  verifyProofFriction,
  summarizeProofFriction
} from '../src/proof-friction.js';
import {buildApplicationCard,buildProofEngagement} from '../src/proof-engagement.js';
import {buildProofReport,verifyProofReport} from '../src/proof-report.js';

function engagement(){
  const card=buildApplicationCard({
    applicationId:'app-friction-001',
    name:'Friction Target',
    domain:'saas',
    framework:'Static HTML',
    frontendArchitecture:'client navigation',
    backendArchitecture:'read-only API',
    repositoryShape:'single repository',
    authenticationModel:'manual auth',
    personas:['guest'],
    criticalWorkflows:[{id:'critical-1',name:'Critical workflow',risk:'high'}],
    environment:{type:'staging',baseUrl:'https://staging.example.test'},
    authorization:{mode:'customer-authorized',authorizedBy:'security@example.test',scopeReference:'AUTH-FRICTION-1'},
    allowedTestScope:{observations:['navigation','network-observation'],notes:'No mutation.'},
    forbiddenActions:['purchase','delete'],
    expectedCapabilities:['full-scan'],
    knownLimitations:[]
  });
  const e=buildProofEngagement({
    engagementId:'pov-friction-001',
    applicationCard:card,
    criticalWorkflowId:'critical-1',
    objective:'Measure customer setup friction.',
    baseline:{},
    witnessRuns:[{runId:'run-friction-1',repositoryHead:'abc',bundleReference:'run-1',resultStatus:'FINDINGS_PRESENT'}],
    outcome:{status:'PENDING',customerConfirmed:false,evidenceReferences:[]},
    commercial:{plan:'pro',priceUsd:499,decision:'PENDING'}
  });
  return {card,e};
}

test('friction contract classifies setup events and derives review status',()=>{
  const {e}=engagement();
  const artifact=buildProofFriction({
    engagement:e,
    frictionEvents:[
      {id:'f1',source:'WITNESS',classification:'WITNESS_DEFECT',summary:'npm resolution required a product-side fix.',witnessRunId:'run-friction-1',retryCount:1,workaroundApplied:false,resolutionClass:'WITNESS_FIXED'},
      {id:'f2',source:'ENVIRONMENT',classification:'ENVIRONMENT_INTERRUPTION',summary:'local server stopped during the scan.',retryCount:1,resolutionClass:'ENVIRONMENT_RECOVERY'},
      {id:'f3',source:'CUSTOMER',classification:'EXPECTED_PREREQUISITE',summary:'customer supplied authorized staging credentials.',resolutionClass:'NONE'}
    ],
    customerChangesRequired:false,
    witnessSetupElapsedSeconds:42,
    effortStatus:'EXCESSIVE'
  });
  assert.equal(artifact.schema,PROOF_FRICTION_SCHEMA);
  assert.equal(artifact.counts.byClassification.WITNESS_DEFECT,1);
  assert.equal(artifact.counts.byClassification.ENVIRONMENT_INTERRUPTION,1);
  assert.equal(artifact.commercialReadiness,'REVIEW_FRICTION');
  assert.equal(verifyProofFriction(artifact),true);
  assert.deepEqual(summarizeProofFriction(artifact).bySource,{WITNESS:1,CUSTOMER:1,TARGET:0,ENVIRONMENT:1});
});

test('customer application changes cannot be recorded without an explanation',()=>{
  const {e}=engagement();
  assert.throws(()=>buildProofFriction({
    engagement:e,
    customerChangesRequired:true,
    effortStatus:'EXCESSIVE'
  }),/customerChangeNotes/);
});

test('customer application changes force commercial review even with bounded elapsed setup',()=>{
  const {e}=engagement();
  const artifact=buildProofFriction({
    engagement:e,
    customerChangesRequired:true,
    customerChangeNotes:'Target route was changed only to accommodate an unsupported WITNESS path.',
    effortStatus:'BOUNDED'
  });
  assert.equal(artifact.commercialReadiness,'REVIEW_FRICTION');
});

test('tampered friction artifact is rejected',()=>{
  const {e}=engagement();
  const artifact=buildProofFriction({engagement:e,effortStatus:'BOUNDED'});
  assert.equal(verifyProofFriction(artifact),true);
  artifact.effortStatus='EXCESSIVE';
  assert.equal(verifyProofFriction(artifact),false);
});

test('proof report carries verified setup friction without turning it into customer outcome',()=>{
  const {card,e}=engagement();
  const friction=buildProofFriction({
    engagement:e,
    frictionEvents:[{
      id:'f1',
      source:'WITNESS',
      classification:'WITNESS_DEFECT',
      summary:'Windows npm resolution needed a WITNESS fix.',
      resolutionClass:'WITNESS_FIXED'
    }],
    effortStatus:'BOUNDED'
  });
  const report=buildProofReport({applicationCard:card,engagement:e,friction});
  assert.equal(report.setupFriction.schema,PROOF_FRICTION_SCHEMA);
  assert.equal(report.setupFriction.frictionEventCount,1);
  assert.equal(report.setupFriction.commercialReadiness,'CLEAR');
  assert.equal(report.customerOutcome.confirmed,false);
  assert.equal(verifyProofReport(report),true);
});

test('invalid friction cannot be attached to a report',()=>{
  const {card,e}=engagement();
  assert.throws(()=>buildProofReport({
    applicationCard:card,
    engagement:e,
    friction:{schema:PROOF_FRICTION_SCHEMA,version:1,engagementId:e.engagementId,applicationId:card.applicationId,applicationFingerprint:card.fingerprint,fingerprint:'bad'}
  }),/valid witness-proof-friction/);
});
