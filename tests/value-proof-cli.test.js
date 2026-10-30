import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {writeSignedBundle} from './support/signed-bundle.mjs';

const execFileAsync=promisify(execFile);
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const CLI=path.join(ROOT,'bin','witness.js');
const ENV={...process.env,WITNESS_EVIDENCE_PUBLIC_KEY_FILE:'',WITNESS_EVIDENCE_PUBLIC_KEYS:'',WITNESS_EVIDENCE_PUBLIC_KEY:''};
const scanResult=(runId)=>({
  schema:'witness-scan.v5',
  runId,
  summary:{confirmedFindings:1,high:0,medium:1,low:0,pagesVisited:8,actionsInventoried:21,safeActionsExecuted:10,businessTruthChecks:1,businessTruthContradictions:0}
});
const OUTCOME={customerConfirmed:true,confirmation:{confirmedBy:'Customer Engineering Lead',confirmationReference:'INC-CLI-1-confirmation',confirmedAt:'2026-10-06T09:00:00Z',method:'ticket'},outcomeType:'regression-investigation',problemReference:'INC-CLI-1',baselineInvestigationMinutes:120,witnessInvestigationMinutes:30,engineeringHourlyRateUsd:100};

test('value proof CLI produces an evidence-bound artifact', async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-value-cli-'));
  const {bundleDir:bundle,publicKeyFile}=await writeSignedBundle(path.join(dir,'bundle'),scanResult('run-cli-value-001'));
  const outcome=path.join(dir,'outcome.json');
  await fs.writeFile(outcome,JSON.stringify(OUTCOME));
  const output=path.join(dir,'value-proof.json');
  try {
    const {stdout}=await execFileAsync(process.execPath,[CLI,'value','proof','--bundle',bundle,'--evidence-public-key',publicKeyFile,'--outcome',outcome,'--plan','pro','--output',output],{cwd:ROOT,env:ENV});
    const proof=JSON.parse(await fs.readFile(output,'utf8'));
    assert.equal(proof.schema,'witness-value-proof.v1');
    assert.equal(proof.status,'CUSTOMER_CONFIRMED');
    assert.equal(proof.economics.monthlyPriceUsd,499);
    assert.equal(proof.economics.hoursSaved,1.5);
    assert.match(stdout,/CUSTOMER_CONFIRMED/);
    // The proof names the bundle its observations were read from.
    const manifest=JSON.parse(await fs.readFile(path.join(bundle,'manifest.json'),'utf8'));
    assert.deepEqual(proof.evidence.bundle,{evidenceSha256:manifest.evidenceSha256,resultSha256:manifest.resultSha256});
  } finally {
    await fs.rm(dir,{recursive:true,force:true});
  }
});

test('value proof CLI reads the run and the baseline only from authenticated bundles that bind their result.json', async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-value-cli-refused-'));
  const outcome=path.join(dir,'outcome.json');
  const output=path.join(dir,'value-proof.json');
  const valueProof=(args)=>execFileAsync(process.execPath,[CLI,'value','proof','--outcome',outcome,'--plan','pro','--output',output,...args],{cwd:ROOT,env:ENV});
  const refused=async(args,pattern)=>{
    await assert.rejects(valueProof(args),(error)=>Number(error.code)===2 && pattern.test(String(error.stderr)));
    assert.equal(await fs.access(output).then(()=>true,()=>false),false,'a refused value proof writes nothing');
  };
  try {
    await fs.writeFile(outcome,JSON.stringify(OUTCOME));
    const current=await writeSignedBundle(path.join(dir,'current'),scanResult('run-cli-value-current'));
    const baseline=await writeSignedBundle(path.join(dir,'baseline'),scanResult('run-cli-value-baseline'));
    // Without the publisher key the signature cannot be checked.
    await refused(['--bundle',current.bundleDir],/publisher-public-key-unavailable/);
    // A result.json outside a bundle is not read.
    await fs.mkdir(path.join(dir,'loose'));
    await fs.copyFile(path.join(current.bundleDir,'result.json'),path.join(dir,'loose','result.json'));
    await refused(['--bundle',path.join(dir,'loose'),'--evidence-public-key',current.publicKeyFile],/needs an evidence bundle/);
    // The baseline is read the same way: a baseline signed with another key does not verify with this one.
    await refused(['--bundle',current.bundleDir,'--evidence-public-key',current.publicKeyFile,'--baseline',baseline.bundleDir],/Value proof baseline source evidence is not publisher-authenticated/);
    // An edited result.json no longer matches the digest its signed manifest names.
    const file=path.join(current.bundleDir,'result.json');
    await fs.writeFile(file,JSON.stringify({...JSON.parse(await fs.readFile(file,'utf8')),summary:{confirmedFindings:9}},null,2));
    await refused(['--bundle',file,'--evidence-public-key',current.publicKeyFile],/resultSha256 mismatch/);
  } finally {
    await fs.rm(dir,{recursive:true,force:true});
  }
});
