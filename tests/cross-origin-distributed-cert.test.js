import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const execFileAsync=promisify(execFile);
test('cross-origin browser truth and distributed trace are executable and fail-closed',async()=>{
  const root=process.cwd();
  await execFileAsync(process.execPath,[path.join(root,'scripts','run-cross-origin-distributed-cert.mjs')],{cwd:root,maxBuffer:4*1024*1024});
  const report=JSON.parse(await fs.readFile(path.join(root,'runs','cross-origin-distributed-cert','result.json'),'utf8'));
  assert.equal(report.status,'PASS');
  assert.equal(report.checks.crossOriginTruth,true);
  assert.equal(report.checks.connectedTrace,true);
  assert.equal(report.checks.noRawAuthInDistributedEvidence,true);
  assert.equal(report.summary.confirmedFindings,0);
});
