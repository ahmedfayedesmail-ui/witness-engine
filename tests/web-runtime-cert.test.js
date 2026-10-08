import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const execFileAsync=promisify(execFile);

test('websocket runtime observation and service-worker containment remain deterministic without retaining secrets',async()=>{
  const root=process.cwd();
  const reports=[];
  for(let attempt=0;attempt<2;attempt++){
    await execFileAsync(process.execPath,[path.join(root,'scripts','run-web-runtime-cert.mjs')],{cwd:root,maxBuffer:4*1024*1024});
    const report=JSON.parse(await fs.readFile(path.join(root,'runs','web-runtime-cert','result.json'),'utf8'));
    assert.equal(report.status,'PASS');
    assert.equal(report.schema,'witness-web-runtime-cert.v2');
    assert.equal(report.checks.websocketObserved,true);
    assert.equal(report.checks.serviceWorkerApiObserved,true);
    assert.equal(report.checks.serviceWorkerContained,true);
    assert.equal(report.checks.noWebSocketSecret,true);
    assert.equal(report.checks.noServiceWorkerSecret,true);
    assert.equal(report.summary.confirmedFindings,0);
    assert.equal(Number.isInteger(report.fixturePort),true);
    assert.ok(report.fixturePort>0);
    reports.push(report);
  }
});
