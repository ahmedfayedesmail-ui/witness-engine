import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const execFileAsync=promisify(execFile);

test('WebRTC browser data-channel compatibility is measured without findings',async()=>{
  const root=process.cwd();
  await execFileAsync(process.execPath,[path.join(root,'scripts','run-webrtc-cert.mjs')],{cwd:root,maxBuffer:4*1024*1024});
  const report=JSON.parse(await fs.readFile(path.join(root,'runs','webrtc-cert','result.json'),'utf8'));
  assert.equal(report.status,'PASS');
  assert.equal(report.checks.browserWebRtcConnected,true);
  assert.equal(report.checks.dataChannelOpen,true);
  assert.equal(report.checks.noConfirmedFindings,true);
});
