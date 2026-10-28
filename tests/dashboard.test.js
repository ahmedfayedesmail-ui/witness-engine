import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createEvidenceStore } from '../src/evidence.js';
import { startDashboard } from '../src/dashboard.js';
import crypto from 'node:crypto';
import { PLAN_FEATURES } from '../src/entitlements.js';
import { createLicenseSigningBytes, resolveRepositoryUrl } from '../src/license.js';

// These tests sign licenses with keys they generate, which only development mode accepts.
process.env.WITNESS_UNLICENSED_DEV = '1';

async function createDashboardLicense() {
  const {privateKey, publicKey}=crypto.generateKeyPairSync('ed25519');
  const repoUrl=await resolveRepositoryUrl(process.cwd());
  const now=Date.now();
  const envelope={schema:'witness-license.v1',kid:'dashboard-test',payload:{licenseId:'lic_dashboard_test',customerId:'customer_dashboard_test',plan:'enterprise-shield',repoUrl,issuedAt:new Date(now-60_000).toISOString(),notBefore:new Date(now-60_000).toISOString(),expiresAt:new Date(now+86_400_000).toISOString(),features:[...PLAN_FEATURES['enterprise-shield']],status:'active'},signature:''};
  envelope.signature=crypto.sign(null,createLicenseSigningBytes(envelope),privateKey).toString('base64url');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-dashboard-license-'));
  const licenseFile=path.join(dir,'license.json');
  const publicKeyFile=path.join(dir,'public.pem');
  await fs.writeFile(licenseFile,JSON.stringify(envelope,null,2),{mode:0o600});
  await fs.writeFile(publicKeyFile,publicKey.export({type:'spki',format:'pem'}),{mode:0o600});
  return {dir,licenseFile,publicKeyFile};
}


test('control plane serves dashboard and health endpoint',async()=>{
  const license=await createDashboardLicense();
  const {server}=await startDashboard({host:'127.0.0.1',port:0,licenseFile:license.licenseFile,licensePublicKeyFile:license.publicKeyFile});
  const port=server.address().port;
  const health=await fetch(`http://127.0.0.1:${port}/api/health`).then(r=>r.json());
  assert.equal(health.ok,true); assert.equal(health.product,'WITNESS');
  const page=await fetch(`http://127.0.0.1:${port}/`).then(r=>r.text());
  assert.match(page,/WITNESS Control Plane/);
  server.close();
  await fs.rm(license.dir,{recursive:true,force:true});
});

test('evidence dashboard lists and verifies existing run artifacts without mutation',async()=>{
  const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'witness-dashboard-'));
  const license=await createDashboardLicense();
  const runDir=path.join(workspace,'runs','demo-run-1');
  const store=await createEvidenceStore(runDir,{runId:'run-demo-1',startUrl:'http://example.test'});
  await store.append('scan.started',{mode:'full'});
  await store.append('finding.confirmed',{code:'JOURNEY-001'});
  await store.finalize({status:'complete'});
  await fs.writeFile(path.join(runDir,'result.json'),JSON.stringify({
    schema:'witness-scan.v5',runId:'run-demo-1',mode:'full',
    authorization:{authorized:true,target:{origin:'http://example.test'}},
    personas:['guest'],summary:{
      pagesVisited:2,statesObserved:3,actionsInventoried:4,safeActionsExecuted:1,
      confirmedFindings:1,businessTruthChecks:0,businessTruthContradictions:0,
      high:0,medium:1,low:0,blocked:[]
    },findings:[{
      code:'JOURNEY-001',severity:'medium',confidence:'confirmed',
      title:'Safe navigation does not cleanly support user re-entry',
      page:'/dashboard',persona:'guest',evidence:{marker:true}
    }]
  },null,2));
  await fs.writeFile(path.join(runDir,'report.html'),'<h1>report</h1>');

  const {server}=await startDashboard({host:'127.0.0.1',port:0,workspace,licenseFile:license.licenseFile,licensePublicKeyFile:license.publicKeyFile});
  const port=server.address().port;
  try{
    const page=await fetch(`http://127.0.0.1:${port}/evidence`).then(r=>r.text());
    assert.match(page,/WITNESS Evidence Dashboard/);

    const runs=await fetch(`http://127.0.0.1:${port}/api/evidence/runs`).then(r=>r.json());
    assert.equal(runs.length,1);
    assert.equal(runs[0].runId,'run-demo-1');
    assert.equal(runs[0].summary.confirmedFindings,1);

    const detail=await fetch(`http://127.0.0.1:${port}/api/evidence/runs/demo-run-1`).then(r=>r.json());
    assert.equal(detail.result.runId,'run-demo-1');
    assert.ok(detail.artifacts.includes('evidence.jsonl'));

    const timeline=await fetch(`http://127.0.0.1:${port}/api/evidence/runs/demo-run-1/timeline`).then(r=>r.json());
    assert.equal(timeline.length,2);
    assert.equal(timeline[1].type,'finding.confirmed');

    const verify=await fetch(`http://127.0.0.1:${port}/api/evidence/runs/demo-run-1/verify`).then(r=>r.json());
    assert.equal(verify.valid,true);
    assert.equal(verify.entries,2);

    const artifact=await fetch(`http://127.0.0.1:${port}/api/evidence/runs/demo-run-1/artifact?name=result.json`);
    assert.equal(artifact.status,200);
    assert.match(await artifact.text(),/JOURNEY-001/);

    const traversal=await fetch(`http://127.0.0.1:${port}/api/evidence/runs/demo-run-1/artifact?name=..%2Fresult.json`);
    assert.equal(traversal.status,400);
  } finally {
    server.close();
    await fs.rm(license.dir,{recursive:true,force:true});
    await fs.rm(workspace,{recursive:true,force:true});
  }
});