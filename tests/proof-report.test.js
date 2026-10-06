import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {buildApplicationCard,buildProofEngagement} from '../src/proof-engagement.js';
import {buildValueProof} from '../src/value-proof.js';
import crypto from 'node:crypto';
import {buildProofReport,buildProofReportFromExecution,verifyProofReport,PROOF_REPORT_SCHEMA} from '../src/proof-report.js';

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

function executionRecord(c, e) {
  const record = {
    schema:'witness-real-world-execution.v1',
    version:1,
    evidenceClass:'OWNER_CONTROLLED_VALIDATION',
    application:{
      applicationId:c.applicationId,
      fingerprint:c.fingerprint,
      environment:c.environment,
      targetOrigin:'https://staging.example.test'
    },
    authorization:{
      authorizationType:'domain-verified',
      targetOrigin:'https://staging.example.test',
      scopes:['read','safe-exploration'],
      fingerprint:'auth-fingerprint'
    },
    criticalWorkflow:{workflowId:e.criticalWorkflowId,proof:{reference:'workflow-proof-test',fingerprint:'workflow-proof-fp',observationStatus:'PASS',stepStatuses:[{stepId:'workflow-step-1',status:'EXPECTED'}]}},
    execution:{
      runId:'run-exec-report-1',
      repositoryHead:'abc999',
      repeatOfRunId:null,
      outcomeStatus:'MEASURED',
      summary:{
        runId:'run-exec-report-1',
        repositoryHead:'abc999',
        pagesObserved:10,
        routesObserved:3,
        statesObserved:5,
        actionsInventoried:20,
        safeActionsExecuted:4,
        confirmedFindings:1,
        blockedCount:0
      }
    },
    evidence:{bundleReference:'runs/exec-report-1',evidenceChainRequired:true},
    friction:null,
    customerValue:{status:'NOT_CLAIMED'},
    notes:null
  };
  const canonical=value=>value&&typeof value==='object'&&!Array.isArray(value)
    ? '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}'
    : Array.isArray(value) ? '['+value.map(canonical).join(',')+']' : JSON.stringify(value);
  record.fingerprint=crypto.createHash('sha256').update(canonical(record)).digest('hex');
  return record;
}

test('proof report can be built directly from a verified execution record without mutating the engagement',()=>{
  const c=card(); const e=engagement(c); const before=JSON.stringify(e);
  const execution=executionRecord(c,e);
  const report=buildProofReportFromExecution({applicationCard:c,engagement:e,execution});
  assert.equal(report.schema,PROOF_REPORT_SCHEMA);
  assert.equal(report.status,'READY_FOR_REVIEW');
  assert.equal(report.technicalEvidence.witnessRuns.at(-1).runId,'run-exec-report-1');
  assert.equal(report.technicalEvidence.witnessRuns.at(-1).bundleReference,'runs/exec-report-1');
  assert.equal(report.technicalEvidence.witnessRuns.at(-1).resultStatus,'MEASURED');
  assert.equal(JSON.stringify(e),before);
});

test('proof report CLI writes parseable JSON with a valid report fingerprint',()=>{
  const c=card(); const e=engagement(c); const execution=executionRecord(c,e);
  const dir=mkdtempSync(path.join(os.tmpdir(),'witness-proof-report-cli-'));
  const cardPath=path.join(dir,'card.json');
  const engagementPath=path.join(dir,'engagement.json');
  const executionPath=path.join(dir,'execution.json');
  const outputPath=path.join(dir,'report.json');
  writeFileSync(cardPath,JSON.stringify(c,null,2)+String.fromCharCode(10));
  writeFileSync(engagementPath,JSON.stringify(e,null,2)+String.fromCharCode(10));
  writeFileSync(executionPath,JSON.stringify(execution,null,2)+String.fromCharCode(10));
  try{
    const run=spawnSync(process.execPath,[path.resolve('bin/witness.js'),'proof','report','from-execution','--application-card',cardPath,'--engagement',engagementPath,'--execution',executionPath,'--output',outputPath],{cwd:process.cwd(),encoding:'utf8'});
    assert.equal(run.status,0,run.stderr||run.stdout);
    const raw=readFileSync(outputPath,'utf8');
    assert.notDeepEqual([...raw.slice(-2)].map(char=>char.charCodeAt(0)),[92,110]);
    const report=JSON.parse(raw);
    assert.equal(report.schema,PROOF_REPORT_SCHEMA);
    assert.equal(verifyProofReport(report),true);
    assert.equal(report.technicalEvidence.witnessRuns.at(-1).runId,execution.execution.runId);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('proof report from execution rejects binding mismatches and tampered execution',()=>{
  const c=card(); const e=engagement(c); const execution=executionRecord(c,e);
  const other=card(); other.applicationId='app-report-other';
  assert.throws(()=>buildProofReportFromExecution({applicationCard:other,engagement:e,execution}),/not bound to the supplied application card/);
  const tampered={...execution,execution:{...execution.execution,runId:'different-run'}};
  assert.throws(()=>buildProofReportFromExecution({applicationCard:c,engagement:e,execution:tampered}),/valid witness-real-world-execution/);
  const otherWorkflow=executionRecord(c,e);
  otherWorkflow.criticalWorkflow={workflowId:'different-workflow',proof:{...execution.criticalWorkflow.proof}};
  const canonical=value=>value&&typeof value==='object'&&!Array.isArray(value)
    ? '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}'
    : Array.isArray(value) ? '['+value.map(canonical).join(',')+']' : JSON.stringify(value);
  otherWorkflow.fingerprint=crypto.createHash('sha256').update(canonical(Object.fromEntries(Object.entries(otherWorkflow).filter(([k])=>k!=='fingerprint').sort(([a],[b])=>a.localeCompare(b))))).digest('hex');
  assert.throws(()=>buildProofReportFromExecution({applicationCard:c,engagement:e,execution:otherWorkflow}),/does not match the proof engagement/);
});
