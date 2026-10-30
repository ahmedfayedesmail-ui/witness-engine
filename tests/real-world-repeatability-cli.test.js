import './support/isolated-home.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createEvidenceStore } from '../src/evidence.js';
import { buildApplicationCard, buildProofEngagement } from '../src/proof-engagement.js';
import { buildCriticalWorkflowsArtifact } from '../src/proof-intake.js';
import { buildRealWorldExecutionRecord } from '../src/real-world-corpus.js';
import { createLocalAuthorization } from '../src/authorization.js';

// These tests sign licenses with keys they generate, which only development mode accepts.
process.env.WITNESS_UNLICENSED_DEV = '1';

function canonical(value){
  if(Array.isArray(value)) return value.map(canonical);
  if(value && typeof value==='object') return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
  return value;
}
// v2 grants: a local (operator-attested) grant signed by this test run's install key.
function signedGrant(origin='https://example.test'){
  return createLocalAuthorization({url:origin, repo:'.', scopes:['read','safe-exploration'], ttlHours:1});
}
async function buildRun(dir,runId,summary,signer,authorization){
  const store=await createEvidenceStore(dir,{runId},{publisherSigner:signer,requirePublisherSignature:true});
  await store.append('run.completed',{runId});
  const workflowConfig=buildCriticalWorkflowsArtifact({workflowName:'Open home',workflowPersona:'guest',workflowRoute:'/'});
  const workflow=workflowConfig.workflows[0];
  const applicationCard=buildApplicationCard({applicationId:'app-cli-repeat',name:'CLI Test',domain:'saas',framework:'NOT_MEASURED',frontendArchitecture:'NOT_MEASURED',backendArchitecture:'NOT_MEASURED',repositoryShape:'NOT_MEASURED',authenticationModel:'NOT_MEASURED',personas:['guest'],criticalWorkflows:[{id:workflow.id,name:'Open home'}],environment:{type:'staging',baseUrl:'https://example.test'},authorization:{mode:'customer-authorized',authorizedBy:'owner',scopeReference:'AUTH-001'},allowedTestScope:{observations:['read','safe-exploration']},forbiddenActions:[]});
  const engagement=buildProofEngagement({engagementId:'eng-cli-repeat-'+runId,applicationCard,criticalWorkflowId:workflow.id,objective:'Repeatability CLI',baseline:{},witnessRuns:[],outcome:{status:'PENDING'},commercial:{decision:'PENDING'}});
  const authorizationInput=authorization || await signedGrant('https://example.test');
  const result={runId,repository:{git:{head:'repo-head'}},output:dir,summary,pages:[{url:'https://example.test/',persona:'guest'}],findings:[{code:'NETWORK-001',severity:'high',page:'/x',persona:''}]};
  const workflowProof={schema:'witness-critical-workflow-proof.v1',source:{runId,repositoryHead:'repo-head'},workflow:[{id:workflow.id,label:workflow.name||'Open home'}],observation:{schema:'witness-critical-workflow-observation.v1',status:'PASS',steps:[{stepId:workflow.id+'-step-1',status:'EXPECTED'}]},publisherSignature:{schema:'witness-critical-workflow-signature.v1',algorithm:'Ed25519',kid:signer.kid,signature:'A'.repeat(86)}};
  const record=buildRealWorldExecutionRecord({applicationCard,engagement,authorization:authorizationInput,criticalWorkflows:workflowConfig,criticalWorkflowId:workflow.id,result,workflowProof});
  // result.json first, then a manifest that names its digest, as a scan finishes a bundle.
  const raw=JSON.stringify(result,null,2)+String.fromCharCode(10);
  await fs.writeFile(path.join(dir,'result.json'),raw);
  await store.finalize({resultSha256:crypto.createHash('sha256').update(raw).digest('hex')});
  await fs.writeFile(path.join(dir,'witness-real-world-execution.v1.json'),JSON.stringify(record,null,2)+String.fromCharCode(10));
}
function runCli(repo,args){
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['bin/witness.js',...args],{cwd:repo});
    let stdout='',stderr='';
    child.stdout.on('data',chunk=>{stdout+=chunk});
    child.stderr.on('data',chunk=>{stderr+=chunk});
    child.on('error',reject);
    child.on('close',code=>resolve({code,stdout:String(stdout),stderr:String(stderr)}));
  });
}

test('proof repeatability CLI verifies signed runs and emits a verified bounded-variance assessment',async()=>{
  const repo=path.resolve('.');
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'witness-repeatability-cli-'));
  try{
    const baseline=path.join(root,'baseline');
    const repeat=path.join(root,'repeat');
    await fs.mkdir(baseline,{recursive:true});
    await fs.mkdir(repeat,{recursive:true});
    const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
    const signer={kid:'cli-test-kid',sign:bytes=>crypto.sign(null,bytes,privateKey)};
    const publicKeyFile=path.join(root,'public.pem');
    await fs.writeFile(publicKeyFile,publicKey.export({type:'spki',format:'pem'}));
    const summary={pagesObserved:8,routesObserved:324,statesObserved:33,actionsInventoried:597,safeActionsExecuted:83,confirmedFindings:1,blockedCount:0};
    const authorization=await signedGrant('https://example.test');
    await buildRun(baseline,'run-cli-a',summary,signer,authorization);
    await buildRun(repeat,'run-cli-b',{...summary,routesObserved:275,statesObserved:29,safeActionsExecuted:70},signer,authorization);
    const output=path.join(root,'assessment.json');
    const result=await runCli(repo,['proof','repeatability','--baseline-dir',baseline,'--repeat-dir',repeat,'--evidence-public-key',publicKeyFile,'--output',output,'--max-pages','8','--max-actions','3','--personas','guest']);
    assert.equal(result.code,0,result.stderr);
    const summaryOutput=JSON.parse(result.stdout);
    assert.equal(summaryOutput.schema,'witness-real-world-repeatability.v1');
    assert.equal(summaryOutput.status,'REPEATABLE_WITH_BOUNDED_VARIANCE');
    assert.equal(summaryOutput.stableFindingSetEqual,true);
    assert.equal(summaryOutput.exactMetrics,false);
    assert.equal(summaryOutput.allFindingSetEqual,true);
    assert.equal(summaryOutput.verified,true);
    assert.equal((await fs.stat(output)).isFile(),true);
    // An edited result.json no longer matches the digest its signed manifest names, so the runs are not compared.
    const repeatResult=JSON.parse(await fs.readFile(path.join(repeat,'result.json'),'utf8'));
    await fs.writeFile(path.join(repeat,'result.json'),JSON.stringify({...repeatResult,findings:[]},null,2));
    const refused=await runCli(repo,['proof','repeatability','--baseline-dir',baseline,'--repeat-dir',repeat,'--evidence-public-key',publicKeyFile,'--output',path.join(root,'refused.json'),'--max-pages','8','--max-actions','3','--personas','guest']);
    assert.equal(refused.code,2,refused.stderr);
    assert.match(refused.stderr,/resultSha256 mismatch/);
  } finally {
    await fs.rm(root,{recursive:true,force:true});
  }
});
