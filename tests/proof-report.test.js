import test from 'node:test';
import assert from 'node:assert/strict';
import {buildApplicationCard,buildProofEngagement} from '../src/proof-engagement.js';
import {buildValueProof} from '../src/value-proof.js';
import {buildProofReport,verifyProofReport,PROOF_REPORT_SCHEMA} from '../src/proof-report.js';

function card(){return buildApplicationCard({applicationId:'app-report-001',name:'Report Target',domain:'saas',framework:'Static HTML',frontendArchitecture:'client navigation',backendArchitecture:'read-only API',repositoryShape:'single repository',authenticationModel:'manual auth',personas:['guest'],criticalWorkflows:[{id:'critical-1',name:'Critical workflow',risk:'high'}],environment:{type:'staging',baseUrl:'https://staging.example.test'},authorization:{mode:'customer-authorized',authorizedBy:'security@example.test',scopeReference:'AUTH-REPORT-1'},allowedTestScope:{observations:['navigation','network-observation'],notes:'No mutation.'},forbiddenActions:['purchase','delete'],expectedCapabilities:['replay'],knownLimitations:[]});}

function engagement(c,confirmed=false,decision='PENDING'){return buildProofEngagement({engagementId:'eng-report-001',applicationCard:c,criticalWorkflowId:'critical-1',objective:'Determine whether WITNESS can prove the workflow regression.',baseline:{investigationMinutes:120,engineersInvolved:1,reproducible:false,evidenceReference:'baseline.md'},witnessRuns:[{runId:'run-report-1',repositoryHead:'abc',bundleReference:'run-1',resultStatus:'FINDINGS_PRESENT'}],outcome:{status:confirmed?'BUY':'PENDING',customerConfirmed:confirmed,evidenceReferences:['run-1/result.json']},commercial:{plan:'pro',priceUsd:499,decision}});}

test('proof report binds application, engagement and optional value proof',()=>{
  const c=card(); const e=engagement(c);
  const value=buildValueProof({result:{schema:'witness-scan.v5',runId:'run-report-1',summary:{confirmedFindings:1}},customerOutcome:{customerConfirmed:false,baselineInvestigationMinutes:120,witnessInvestigationMinutes:60,engineeringHourlyRateUsd:100},monthlyPriceUsd:499});
  const report=buildProofReport({applicationCard:c,engagement:e,valueProof:value,summary:{customerValueStatement:null}});
  assert.equal(report.schema,PROOF_REPORT_SCHEMA); assert.equal(report.status,'READY_FOR_REVIEW'); assert.equal(report.application.applicationCardFingerprint,c.fingerprint); assert.equal(report.valueProof.status,'READY_FOR_CUSTOMER_REVIEW'); assert.equal(verifyProofReport(report),true);
});

test('customer-confirmed report requires matching customer-confirmed value proof',()=>{
  const c=card(); const e=engagement(c,true,'BUY');
  assert.throws(()=>buildProofReport({applicationCard:c,engagement:e,valueProof:buildValueProof({result:{schema:'witness-scan.v5',runId:'run-report-1',summary:{}},customerOutcome:{customerConfirmed:false,baselineInvestigationMinutes:60,witnessInvestigationMinutes:30},monthlyPriceUsd:499})}),/customer-confirmed value proof/);
  assert.throws(()=>buildProofReport({applicationCard:c,engagement:e}),/customer-confirmed value proof/);
});

test('customer-confirmed report carries structured confirmation metadata',()=>{
  const c=card(); const e=engagement(c,true,'BUY');
  const value=buildValueProof({
    result:{schema:'witness-scan.v5',runId:'run-report-1',summary:{}},
    customerOutcome:{
      customerConfirmed:true,
      confirmation:{confirmedBy:'Customer Engineering Lead',confirmationReference:'REPORT-CONF-1',confirmedAt:'2026-10-06T09:00:00Z',method:'ticket'},
      baselineInvestigationMinutes:60,
      witnessInvestigationMinutes:30
    },
    monthlyPriceUsd:499
  });
  const report=buildProofReport({applicationCard:c,engagement:e,valueProof:value});
  assert.equal(report.status,'CUSTOMER_CONFIRMED_BUY');
  assert.deepEqual(report.executiveSummary.customerConfirmation,value.outcome.confirmation);
  assert.equal(verifyProofReport(report),true);
});

test('report fingerprint rejects tampering',()=>{const c=card();const e=engagement(c);const report=buildProofReport({applicationCard:c,engagement:e});assert.equal(verifyProofReport(report),true);report.commercial.priceUsd=1;assert.equal(verifyProofReport(report),false);});