import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const execFileAsync=promisify(execFile);

test('real synthetic three-service runtime is normalized and correlated without raw secret retention',async()=>{
  const root=process.cwd();
  const script=path.join(root,'scripts','run-distributed-runtime-cert.mjs');
  const result=await execFileAsync(process.execPath,[script],{cwd:root,maxBuffer:4*1024*1024});
  const report=JSON.parse(await fs.readFile(path.join(root,'runs','distributed-runtime-cert','result.json'),'utf8'));
  assert.match(result.stdout,/"status": "PASS"/);
  assert.equal(report.status,'PASS');
  assert.equal(report.spanCount,3);
  assert.deepEqual(report.services,['gateway','ledger-service','risk-service']);
  assert.equal(report.correlation.connected,true);
  assert.equal(JSON.stringify(report.observation).includes('SYNTHETIC-DISTRIBUTED-SECRET-NOT-REAL'),false);
});
