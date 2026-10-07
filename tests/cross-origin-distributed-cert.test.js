import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const execFileAsync=promisify(execFile);
test('cross-origin browser truth and distributed trace are executable and fail-closed',async()=>{
  const root=process.cwd();
  const runDir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-cross-origin-cert-'));
  try {
    await execFileAsync(process.execPath,[path.join(root,'scripts','run-cross-origin-distributed-cert.mjs')],{
      cwd:root,
      env:{...process.env,WITNESS_CROSS_ORIGIN_CERT_RUN_DIR:runDir},
      maxBuffer:4*1024*1024
    });
    const report=JSON.parse(await fs.readFile(path.join(runDir,'result.json'),'utf8'));
    assert.equal(report.status,'PASS');
    assert.equal(report.checks.crossOriginTruth,true);
    assert.equal(report.checks.connectedTrace,true);
    assert.equal(report.checks.noRawAuthInDistributedEvidence,true);
    assert.equal(report.summary.confirmedFindings,0);
  } finally {
    await fs.rm(runDir,{recursive:true,force:true});
  }
});
