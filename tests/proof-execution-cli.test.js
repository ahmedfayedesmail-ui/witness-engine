import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync=promisify(execFile);
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const CLI=path.join(ROOT,'bin','witness.js');

function canonical(value){
  if(Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  if(value&&typeof value==='object') return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  return JSON.stringify(value);
}

function record(){
  const unsigned={
    schema:'witness-real-world-execution.v1',
    version:1,
    evidenceClass:'OWNER_CONTROLLED_VALIDATION',
    application:{applicationId:'app-cli-verify',fingerprint:'card',environment:{type:'local',baseUrl:'http://127.0.0.1:3000'},targetOrigin:'http://127.0.0.1:3000'},
    authorization:{authorizationType:'local-repository',targetOrigin:'http://127.0.0.1:3000',scopes:['read','safe-exploration'],fingerprint:'auth'},
    criticalWorkflow:{workflowId:'workflow-1',proof:{reference:'fixture:workflow-proof',fingerprint:null,observationStatus:'PASS',stepStatuses:[{stepId:'workflow-1-step-1',status:'EXPECTED'}]}},
    execution:{runId:'run-cli-verify',repositoryHead:'abc',repeatOfRunId:null,outcomeStatus:'MEASURED',summary:{runId:'run-cli-verify',repositoryHead:'abc',pagesObserved:1,routesObserved:1,statesObserved:null,actionsInventoried:null,safeActionsExecuted:null,confirmedFindings:null,blockedCount:0}},
    evidence:{bundleReference:'./bundle',evidenceChainRequired:true},
    friction:null,
    customerValue:{status:'NOT_CLAIMED'},
    notes:null
  };
  return {...unsigned,fingerprint:crypto.createHash('sha256').update(canonical(unsigned)).digest('hex')};
}

test('proof execution-verify CLI accepts a valid execution record and rejects tampering',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-exec-verify-cli-'));
  try{
    const input=path.join(dir,'execution.json');
    await fs.writeFile(input,JSON.stringify(record(),null,2));
    const ok=await execFileAsync(process.execPath,[CLI,'proof','execution-verify','--input',input],{cwd:ROOT});
    const parsed=JSON.parse(ok.stdout);
    assert.equal(parsed.valid,true);
    assert.equal(parsed.executionRecordIntegrity,true);
    assert.equal(parsed.evidenceBundleVerificationRequiredSeparately,true);

    const tampered=JSON.parse(await fs.readFile(input,'utf8'));
    tampered.execution.runId='tampered';
    await fs.writeFile(input,JSON.stringify(tampered,null,2));
    await assert.rejects(
      execFileAsync(process.execPath,[CLI,'proof','execution-verify','--input',input],{cwd:ROOT}),
      error=>error.code===11
    );
  }finally{
    await fs.rm(dir,{recursive:true,force:true});
  }
});

test('proof execute CLI uses parseable artifact serializers for emitted proof files', async () => {
  const source = await fs.readFile(CLI, 'utf8');
  assert.equal(source.includes('await writeCriticalWorkflowProof(workflowProofPath,workflowProof);'), true);
  assert.equal(source.includes("await fs.writeFile(recordPath,serializeProofExecutionRecord(record),{mode:0o644});"), true);
  assert.equal(source.includes("workflowProofPath,JSON.stringify(workflowProof,null,2)+'\\\\n'"), false);
  assert.equal(source.includes("recordPath,JSON.stringify(record,null,2)+'\\\\n'"), false);
});
