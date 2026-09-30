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
