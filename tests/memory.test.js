import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { updateBehaviorMemory, readBehaviorMemory } from '../src/memory.js';

test('behavior memory persists bounded run history and known findings', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-memory-'));
  const file=path.join(dir,'memory.json');
  const stateModel={schema:'witness-state-model.v1',states:[],transitions:[],summary:{states:0,transitions:0}};
  const result={runId:'r1',authorization:{origin:'https://example.test'},mode:'full',summary:{confirmedFindings:1},findings:[{code:'TRUTH-001',page:'/checkout',persona:'customer',severity:'high'}],repository:null};
  const sentinel={gate:{status:'FAIL'},risk:{riskBand:'high',riskScore:75}};
  const out=await updateBehaviorMemory(file,{result,stateModel,sentinel});
  assert.equal(out.enabled,true);
  const memory=await readBehaviorMemory(file);
  assert.equal(memory.runs.length,1);
  assert.equal(Object.keys(memory.knownFindings).length,1);
});

test('persistent memory automatically fails the release gate on auth boundary regression', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-memory-regression-'));
  const file = path.join(dir, 'memory.json');
  const stateModel={schema:'witness-state-model.v1',states:[],transitions:[],summary:{states:0,transitions:0}};

  const first={
    runId:'r-old',
    authorization:{origin:'https://example.test'},
    mode:'full',
    pages:[{persona:'guest',url:'https://example.test/refund',state:'forbidden',text:'Access denied',transitions:[]}],
    summary:{confirmedFindings:0},
    findings:[],
    sentinel:{gate:{status:'PASS'},risk:{riskBand:'low',riskScore:0}}
  };
  const second={
    runId:'r-new',
    authorization:{origin:'https://example.test'},
    mode:'full',
    pages:[{persona:'guest',url:'https://example.test/refund',state:'neutral',text:'Refund',transitions:[]}],
    summary:{confirmedFindings:0},
    findings:[],
    sentinel:{gate:{status:'PASS'},risk:{riskBand:'low',riskScore:0}}
  };

  await updateBehaviorMemory(file,{result:first,stateModel,sentinel:{gate:{status:'PASS'},risk:{riskBand:'low',riskScore:0}}});
  const secondMemory = await updateBehaviorMemory(file,{result:second,stateModel,sentinel:{gate:{status:'PASS'},risk:{riskBand:'low',riskScore:0}}});

  assert.equal(second.regressionMemory.status,'FAIL');
  assert.equal(second.regressionMemory.summary.authorizationRegressions,1);
  assert.equal(second.sentinel.gate.status,'FAIL');

  const memory=await readBehaviorMemory(file);
  assert.equal(memory.regressionRuns.length,2);
  assert.equal(memory.regressionRuns[1].regressionStatus,'FAIL');
  assert.equal(secondMemory.timeline.entries.length, 2);
  assert.equal(secondMemory.timeline.entries[1].losses.authorizationRegressions.length, 1);
});
