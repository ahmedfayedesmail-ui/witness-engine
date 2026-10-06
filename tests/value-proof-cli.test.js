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

test('value proof CLI produces an evidence-bound artifact', async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-value-cli-'));
  const bundle=path.join(dir,'bundle');
  await fs.mkdir(bundle,{recursive:true});
  await fs.writeFile(path.join(bundle,'result.json'),JSON.stringify({
    schema:'witness-scan.v5',
    runId:'run-cli-value-001',
    summary:{confirmedFindings:1,high:0,medium:1,low:0,pagesVisited:8,actionsInventoried:21,safeActionsExecuted:10,businessTruthChecks:1,businessTruthContradictions:0}
  }));
  const outcome=path.join(dir,'outcome.json');
  await fs.writeFile(outcome,JSON.stringify({customerConfirmed:true,confirmation:{confirmedBy:'Customer Engineering Lead',confirmationReference:'INC-CLI-1-confirmation',confirmedAt:'2026-10-06T09:00:00Z',method:'ticket'},outcomeType:'regression-investigation',problemReference:'INC-CLI-1',baselineInvestigationMinutes:120,witnessInvestigationMinutes:30,engineeringHourlyRateUsd:100}));
  const output=path.join(dir,'value-proof.json');
  try {
    const {stdout}=await execFileAsync(process.execPath,[path.join(ROOT,'bin','witness.js'),'value','proof','--bundle',bundle,'--outcome',outcome,'--plan','pro','--output',output],{cwd:ROOT});
    const proof=JSON.parse(await fs.readFile(output,'utf8'));
    assert.equal(proof.schema,'witness-value-proof.v1');
    assert.equal(proof.status,'CUSTOMER_CONFIRMED');
    assert.equal(proof.economics.monthlyPriceUsd,499);
    assert.equal(proof.economics.hoursSaved,1.5);
    assert.match(stdout,/CUSTOMER_CONFIRMED/);
  } finally {
    await fs.rm(dir,{recursive:true,force:true});
  }
});
