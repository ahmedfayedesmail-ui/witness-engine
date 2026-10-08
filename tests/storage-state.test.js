import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {loadStorageState,validateStorageState} from '../src/storage-state.js';

const valid={
  cookies:[{name:'session',value:'SYNTHETIC',domain:'app.test',path:'/',secure:true,httpOnly:true}],
  origins:[{origin:'https://app.test',localStorage:[{name:'role',value:'customer'}]}]
};

test('storage state validator accepts canonical Playwright state and returns a copy', async()=>{
  const out=validateStorageState(valid,{source:'unit'});
  assert.deepEqual(out,valid);
  assert.notEqual(out,valid);
  assert.notEqual(out.cookies[0],valid.cookies[0]);
  assert.notEqual(out.origins[0].localStorage,valid.origins[0].localStorage);
});

test('storage state validator fails closed on malformed shape', ()=>{
  assert.throws(()=>validateStorageState(null,{source:'unit'}),/expected an object/);
  assert.throws(()=>validateStorageState({cookies:{},origins:[]},{source:'unit'}),/cookies must be an array/);
  assert.throws(()=>validateStorageState({cookies:[],origins:{}},{source:'unit'}),/origins must be an array/);
  assert.throws(()=>validateStorageState({cookies:[{name:'session',value:'x'}],origins:[]},{source:'unit'}),/requires a non-empty domain/);
  assert.throws(()=>validateStorageState({cookies:[],origins:[{origin:'ftp://app.test'}]},{source:'unit'}),/must use http or https/);
  assert.throws(()=>validateStorageState({cookies:[],origins:[{origin:'https://app.test',localStorage:{}}]},{source:'unit'}),/localStorage must be an array/);
});

test('storage state loader distinguishes missing files and invalid JSON instead of converting either to empty guest state', async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-storage-state-'));
  try {
    const missing=path.join(dir,'missing.json');
    await assert.rejects(()=>loadStorageState(missing,{source:'customer profile'}),/Could not read customer profile file/);

    const invalid=path.join(dir,'invalid.json');
    await fs.writeFile(invalid,'{not-json');
    await assert.rejects(()=>loadStorageState(invalid,{source:'customer profile'}),/Invalid JSON in customer profile file/);

    const malformed=path.join(dir,'malformed.json');
    await fs.writeFile(malformed,JSON.stringify({cookies:[],origins:{}}));
    await assert.rejects(()=>loadStorageState(malformed,{source:'customer profile'}),/origins must be an array/);

    const good=path.join(dir,'good.json');
    await fs.writeFile(good,JSON.stringify(valid));
    assert.deepEqual(await loadStorageState(good,{source:'customer profile'}),valid);
  } finally {
    await fs.rm(dir,{recursive:true,force:true});
  }
});
