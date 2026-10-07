import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const ROOT=process.cwd();
const SERVER=path.join(ROOT,'fixtures/edge-proxy-csp/server.mjs');

test('reverse proxy strict CSP and backend forwarding remain measurable and safe',async()=>{
  let port=0;
  const child=spawn(process.execPath,[SERVER],{cwd:ROOT,env:{...process.env,PORT:'0',BACKEND_PORT:'0'},stdio:['ignore','pipe','pipe']});
  try{
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('fixture-start-timeout')),10000);
      child.stdout.on('data',d=>{const match=String(d).match(/EDGE_READY (\d+)/);if(match){port=Number(match[1]);clearTimeout(timer);resolve();}});
      child.stderr.on('data',d=>{const s=String(d);if(s.includes('EADDRINUSE')){clearTimeout(timer);reject(new Error(s));}});
      child.once('error',reject);
      child.once('exit',code=>{if(code!==null&&code!==0)reject(new Error('fixture-exited:'+code));});
    });
    const home=await fetch('http://127.0.0.1:'+port+'/');
    assert.equal(home.status,200);
    assert.match(home.headers.get('content-security-policy')||'',/script-src 'self'/);
    assert.equal(home.headers.get('x-content-type-options'),'nosniff');
    const api=await fetch('http://127.0.0.1:'+port+'/api/state');
    assert.equal(api.status,200);
    assert.deepEqual(await api.json(),{status:'ok'});
  }finally{
    if(child.exitCode===null){child.kill();await new Promise(resolve=>child.once('exit',resolve));}
  }
});
