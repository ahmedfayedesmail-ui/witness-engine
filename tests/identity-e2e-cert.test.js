import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const execFileAsync=promisify(execFile);
test('synthetic OIDC and SAML browser flows complete and normalized evidence omits identity secrets',async()=>{
  const root=process.cwd();
  await execFileAsync(process.execPath,[path.join(root,'scripts','run-identity-e2e-cert.mjs')],{cwd:root,maxBuffer:4*1024*1024});
  const report=JSON.parse(await fs.readFile(path.join(root,'runs','identity-e2e-cert','result.json'),'utf8'));
  assert.equal(report.status,'PASS');
  assert.equal(report.checks.oidcBrowserFlow,true);
  assert.equal(report.checks.samlBrowserFlow,true);
  assert.equal(report.checks.oidcObservationSanitized,true);
  assert.equal(report.checks.samlObservationSanitized,true);
});
