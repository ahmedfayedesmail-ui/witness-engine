import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const execFileAsync=promisify(execFile);
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const CLI=path.join(ROOT,'bin','witness.js');

function applicationInput(){
  return {
    applicationId:'app-cli-001',
    name:'CLI Proof Target',
    domain:'saas',
    framework:'Static HTML + Vanilla JavaScript',
    frontendArchitecture:'client-side navigation',
    backendArchitecture:'read-only API-backed',
    repositoryShape:'single repository',
    authenticationModel:'manual-auth where required',
    personas:['guest'],
    criticalWorkflows:[{id:'login-dashboard',name:'Login to dashboard',risk:'high'}],
    environment:{type:'staging',baseUrl:'https://staging.example.test'},
    authorization:{mode:'customer-authorized',authorizedBy:'security@example.test',scopeReference:'AUTH-CLI-001'},
    allowedTestScope:{observations:['navigation','browser-state','network-observation'],notes:'No mutation.'},
    forbiddenActions:['purchase','delete','refund'],
    expectedCapabilities:['full-scan','replay'],
    knownLimitations:[]
  };
}

test('proof CLI creates and verifies application cards and proof engagements',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-proof-cli-'));
  try{
    const appInput=path.join(dir,'application-input.json');
    const card=path.join(dir,'application-card.json');
    const engagementInput=path.join(dir,'engagement-input.json');
    const engagement=path.join(dir,'engagement.json');
    await fs.writeFile(appInput,JSON.stringify(applicationInput(),null,2));
    await fs.writeFile(engagementInput,JSON.stringify({
      engagementId:'pov-cli-001',
      criticalWorkflowId:'login-dashboard',
      objective:'Measure whether WITNESS improves investigation of the critical workflow.',
      baseline:{investigationMinutes:null,engineersInvolved:null,reproducible:null,evidenceReference:null},
      witnessRuns:[{runId:'run-cli-1',resultStatus:'FINDINGS_PRESENT'}],
      outcome:{status:'PENDING',customerConfirmed:false,evidenceReferences:[]},
      commercial:{plan:'pro',priceUsd:499,decision:'PENDING'}
    },null,2));

    await execFileAsync(process.execPath,[CLI,'proof','application','init','--input',appInput,'--output',card],{cwd:ROOT});
    let verification=JSON.parse((await execFileAsync(process.execPath,[CLI,'proof','application','verify','--input',card],{cwd:ROOT})).stdout);
    assert.equal(verification.valid,true);
    const builtCard=JSON.parse(await fs.readFile(card,'utf8'));
    assert.equal(builtCard.schema,'witness-application-card.v1');

    await execFileAsync(process.execPath,[CLI,'proof','engagement','init','--application-card',card,'--input',engagementInput,'--output',engagement],{cwd:ROOT});
    verification=JSON.parse((await execFileAsync(process.execPath,[CLI,'proof','engagement','verify','--input',engagement],{cwd:ROOT})).stdout);
    assert.equal(verification.valid,true);
    const builtEngagement=JSON.parse(await fs.readFile(engagement,'utf8'));
    assert.equal(builtEngagement.schema,'witness-proof-engagement.v1');
    assert.equal(builtEngagement.applicationFingerprint,builtCard.fingerprint);
    assert.equal(builtEngagement.outcome.status,'PENDING');
  }finally{
    await fs.rm(dir,{recursive:true,force:true});
  }
});

test('proof CLI rejects tampered application cards',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-proof-cli-tamper-'));
  try{
    const appInput=path.join(dir,'application-input.json');
    const card=path.join(dir,'application-card.json');
    await fs.writeFile(appInput,JSON.stringify(applicationInput()));
    await execFileAsync(process.execPath,[CLI,'proof','application','init','--input',appInput,'--output',card],{cwd:ROOT});
    const parsed=JSON.parse(await fs.readFile(card,'utf8'));
    parsed.framework='Tampered';
    await fs.writeFile(card,JSON.stringify(parsed,null,2));
    await assert.rejects(
      execFileAsync(process.execPath,[CLI,'proof','application','verify','--input',card],{cwd:ROOT}),
      error=>error.code===11
    );
  }finally{
    await fs.rm(dir,{recursive:true,force:true});
  }
});
