import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createEvidenceStore } from '../src/evidence.js';
import { startDashboard } from '../src/dashboard.js';

test('control plane serves dashboard and health endpoint',async()=>{
  const {server,url}=await startDashboard({host:'127.0.0.1',port:0});
  const port=server.address().port;
  const health=await fetch(`http://127.0.0.1:${port}/api/health`).then(r=>r.json());
  assert.equal(health.ok,true); assert.equal(health.product,'WITNESS');
  const page=await fetch(`http://127.0.0.1:${port}/`).then(r=>r.text());
  assert.match(page,/WITNESS Control Plane/);
  server.close();
});

test('evidence dashboard lists and verifies existing run artifacts without mutation',async()=>{
  const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'witness-dashboard-'));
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

  const {server}=await startDashboard({host:'127.0.0.1',port:0,workspace});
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
  }
});