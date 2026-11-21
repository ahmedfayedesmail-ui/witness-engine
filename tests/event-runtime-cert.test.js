import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const execFileAsync=promisify(execFile);
test('synthetic broker event runtime is delivered and normalized without raw payload retention',async()=>{
  const root=process.cwd();
  await execFileAsync(process.execPath,[path.join(root,'scripts','run-event-runtime-cert.mjs')],{cwd:root,maxBuffer:4*1024*1024});
  const report=JSON.parse(await fs.readFile(path.join(root,'runs','event-runtime-cert','result.json'),'utf8'));
  assert.equal(report.status,'PASS');
  assert.equal(report.checks.metadataComplete,true);
  assert.equal(report.checks.payloadHashed,true);
  assert.equal(report.checks.noSecretRetention,true);
  assert.equal(report.checks.customerIdentifierNotRetained,true);
});
