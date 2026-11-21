import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import crypto from 'node:crypto';
import {normalizeDistributedTrace,correlateTrace} from '../src/distributed-observation.js';

const ROOT=process.cwd();
const fixture=path.join(ROOT,'fixtures','compatibility-microservices','server.mjs');
const runDir=path.join(ROOT,'runs','distributed-runtime-cert');
const traceFile=path.join(runDir,'runtime-trace.json');
await fs.rm(runDir,{recursive:true,force:true});
await fs.mkdir(runDir,{recursive:true});
const procs=[];
function start(service,port,extra={}){
  const p=spawn(process.execPath,[fixture],{
    cwd:ROOT,
    env:{...process.env,SERVICE:service,PORT:String(port),TRACE_OUTPUT:traceFile,...extra},
    stdio:['ignore','pipe','pipe']
  });
  p.stdout.on('data',d=>process.stdout.write(d));
  p.stderr.on('data',d=>process.stderr.write(d));
  procs.push(p); return p;
}
async function wait(url,timeout=10000){
  const started=Date.now();
  while(Date.now()-started<timeout){
    try{const r=await fetch(url);if(r.ok)return;}catch{}
    await new Promise(r=>setTimeout(r,100));
  }
  throw new Error('Timed out waiting for '+url);
}
try{
  start('risk-service',5191);
  await wait('http://127.0.0.1:5191/health');
  start('ledger-service',5192);
  await wait('http://127.0.0.1:5192/health');
  start('gateway',5190,{UPSTREAM:'http://127.0.0.1:5191',LEDGER:'http://127.0.0.1:5192'});
  await wait('http://127.0.0.1:5190/health');

  const response=await fetch('http://127.0.0.1:5190/transfer',{
    method:'POST',
    headers:{'content-type':'application/json'},
    body:JSON.stringify({amount:12500})
  });
  if(!response.ok) throw new Error('Gateway transfer failed with '+response.status);

  const raw=JSON.parse(await fs.readFile(traceFile,'utf8'));
  const observation=normalizeDistributedTrace(raw);
  const correlation=correlateTrace(observation.spans);
  const serialized=JSON.stringify(observation);
  const checks={
    threeServiceSpans:observation.spanCount===3,
    expectedServices:JSON.stringify(observation.services)===JSON.stringify(['gateway','ledger-service','risk-service']),
    connected:correlation.connected,
    noRawSecret:!serialized.includes('SYNTHETIC-DISTRIBUTED-SECRET-NOT-REAL')
  };
  if(!Object.values(checks).every(Boolean)) throw new Error('Distributed runtime certification checks failed: '+JSON.stringify(checks));
  const rawTraceSha256=crypto.createHash('sha256').update(await fs.readFile(traceFile)).digest('hex');
  const report={
    schema:'witness-distributed-runtime-cert.v1',
    status:'PASS',
    traceId:observation.traceId,
    spanCount:observation.spanCount,
    services:observation.services,
    correlation,
    checks,
    rawTraceSha256,
    observation
  };
  await fs.writeFile(path.join(runDir,'result.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({status:report.status,traceId:report.traceId,spanCount:report.spanCount,services:report.services,connected:report.correlation.connected,noRawSecret:checks.noRawSecret,output:path.join(runDir,'result.json')},null,2));
}finally{
  for(const p of procs){try{p.kill();}catch{}}
}
