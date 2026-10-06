import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {buildRealWorldRepeatabilityAssessment,verifyRealWorldRepeatabilityAssessment,REAL_WORLD_REPEATABILITY_SCHEMA} from '../src/real-world-repeatability.js';

function canonical(value){if(Array.isArray(value))return value.map(canonical);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map((key)=>[key,canonical(value[key])]));return value;}
function fingerprint(value){return crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');}
function record(runId,summary,overrides={}){const base={schema:'witness-real-world-execution.v1',version:1,evidenceClass:'OWNER_CONTROLLED_VALIDATION',application:{applicationId:'app-1',fingerprint:'app-fp',environment:{type:'development',baseUrl:'http://127.0.0.1:3000'},targetOrigin:'http://127.0.0.1:3000'},authorization:{authorizationType:'local-repository',targetOrigin:'http://127.0.0.1:3000',scopes:['read','safe-exploration'],fingerprint:'auth-fp'},criticalWorkflow:{workflowId:'workflow-1',proof:{reference:'workflow-proof-test',fingerprint:'workflow-proof-fp',observationStatus:'PASS',stepStatuses:[{stepId:'workflow-1-step-1',status:'EXPECTED'}]}},execution:{runId,repositoryHead:'repo-head',repeatOfRunId:null,outcomeStatus:'MEASURED',summary},evidence:{bundleReference:'./'+runId,evidenceChainRequired:true},friction:null,customerValue:{status:'NOT_CLAIMED'},notes:null,...overrides};return {...base,fingerprint:fingerprint(base)};}
function result(runId,findings,summary={}){return {runId,repository:{git:{head:'repo-head'}},authorization:{origin:'http://127.0.0.1:3000'},pages:[{url:'http://127.0.0.1:3000/#/',persona:'guest'}],findings,summary:{pagesVisited:1,routesDiscovered:1,statesObserved:1,actionsInventoried:1,safeActionsExecuted:1,confirmedFindings:findings.length,blocked:[],...summary}};}
const controls=()=>({maxPages:8,maxActionsPerPage:3,personas:['guest']});

test('repeatability assessment classifies identical evidence as REPEATABLE',()=>{
  const findings=[{code:'NETWORK-001',severity:'high',page:'https://github.com/juice-shop/juice-shop',persona:''}];
  const summary={pagesObserved:1,routesObserved:1,statesObserved:1,actionsInventoried:1,safeActionsExecuted:1,confirmedFindings:1,blockedCount:0};
  const assessment=buildRealWorldRepeatabilityAssessment({baselineRecord:record('run-a',{...summary,runId:'run-a'}),repeatRecord:record('run-b',{...summary,runId:'run-b'}),baselineResult:result('run-a',findings),repeatResult:result('run-b',findings),executionControls:controls()});
  assert.equal(assessment.schema,REAL_WORLD_REPEATABILITY_SCHEMA);
  assert.equal(assessment.status,'REPEATABLE');
  assert.equal(verifyRealWorldRepeatabilityAssessment(assessment),true);
});

test('repeatability assessment classifies bounded exploration variance while preserving stable high findings',()=>{
  const common=[{code:'NETWORK-001',severity:'high',page:'https://github.com/juice-shop/juice-shop',persona:''}];
  const run1=common.concat([{code:'UX-001',severity:'low',page:'http://127.0.0.1:3000/#/',persona:''}]);
  const run2=common.concat([{code:'UX-001',severity:'low',page:'http://127.0.0.1:3000/#/',persona:''},{code:'JOURNEY-001',severity:'medium',page:'https://github.com/juice-shop/juice-shop',persona:'guest'}]);
  const aSummary={pagesObserved:8,routesObserved:271,statesObserved:26,actionsInventoried:509,safeActionsExecuted:57,confirmedFindings:21,blockedCount:0};
  const bSummary={pagesObserved:8,routesObserved:324,statesObserved:33,actionsInventoried:597,safeActionsExecuted:83,confirmedFindings:15,blockedCount:0};
  const assessment=buildRealWorldRepeatabilityAssessment({baselineRecord:record('run-a',{...aSummary,runId:'run-a'}),repeatRecord:record('run-b',{...bSummary,runId:'run-b'}),baselineResult:result('run-a',run1),repeatResult:result('run-b',run2),executionControls:controls()});
  assert.equal(assessment.status,'REPEATABLE_WITH_BOUNDED_VARIANCE');
  assert.deepEqual(assessment.findings.missingStableFindings,[]);
  assert.deepEqual(assessment.findings.addedStableFindings,[]);
  assert.equal(assessment.variance.classification,'BOUNDED_EXPLORATION_VARIANCE');
  assert.equal(assessment.variance.metrics.routesObserved.delta,53);
  assert.equal(assessment.policy.customerValueClaimed,false);
});

test('repeatability assessment refuses mismatched application binding',()=>{
  const summary={pagesObserved:1,routesObserved:1,statesObserved:1,actionsInventoried:1,safeActionsExecuted:1,confirmedFindings:0,blockedCount:0};
  const baseline=record('run-a',{...summary,runId:'run-a'});
  const repeat=record('run-b',{...summary,runId:'run-b'},{application:{...baseline.application,fingerprint:'different-app-fp'}});
  const assessment=buildRealWorldRepeatabilityAssessment({baselineRecord:baseline,repeatRecord:repeat,baselineResult:result('run-a',[]),repeatResult:result('run-b',[]),executionControls:controls()});
  assert.equal(assessment.status,'INCONCLUSIVE');
  assert.equal(assessment.invariants.binding.applicationFingerprint,false);
});

test('repeatability assessment rejects high-severity finding drift',()=>{
  const summary={pagesObserved:1,routesObserved:1,statesObserved:1,actionsInventoried:1,safeActionsExecuted:1,confirmedFindings:1,blockedCount:0};
  const assessment=buildRealWorldRepeatabilityAssessment({baselineRecord:record('run-a',{...summary,runId:'run-a'}),repeatRecord:record('run-b',{...summary,runId:'run-b'}),baselineResult:result('run-a',[{code:'NETWORK-001',severity:'high',page:'/x',persona:''}]),repeatResult:result('run-b',[{code:'NETWORK-002',severity:'high',page:'/x',persona:''}]),executionControls:controls()});
  assert.equal(assessment.status,'NON_REPEATABLE');
  assert.equal(assessment.invariants.stableFindingSetEqual,false);
});
