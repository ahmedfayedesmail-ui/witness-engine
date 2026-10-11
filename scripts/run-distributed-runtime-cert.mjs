import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import crypto from 'node:crypto';
import {normalizeDistributedTrace,correlateTrace} from '../src/distributed-observation.js';

const ROOT=process.cwd();
const fixture=path.join(ROOT,'fixtures','compatibility-microservices','server.mjs');
const outputDir=path.join(ROOT,'runs','distributed-runtime-cert');
const workDir=path.join(ROOT,'runs',`.distributed-runtime-cert-${process.pid}-${crypto.randomUUID()}`);
const traceFile=path.join(workDir,'runtime-trace.json');
await fs.mkdir(workDir,{recursive:true});
const procs=[];

async function allocatePorts(count){
  const probes=Array.from({length:count},()=>net.createServer());
  try{
    await Promise.all(probes.map(server=>new Promise((resolve,reject)=>{
      server.once('error',reject);
      server.listen(0,'127.0.0.1',resolve);
    })));
    return probes.map(server=>server.address().port);
  }finally{
    await Promise.all(probes.map(server=>new Promise(resolve=>{
      if(!server.listening)return resolve();
      server.close(()=>resolve());
    })));
  }
}

function start(service,port,extra={}){
  const p=spawn(process.execPath,[fixture],{
    cwd:ROOT,
    env:{...process.env,SERVICE:service,PORT:String(port),TRACE_OUTPUT:traceFile,...extra},
    stdio:['ignore','pipe','pipe']
  });
  p.stdout.on('data',d=>process.stdout.write(d));
  p.stderr.on('data',d=>process.stderr.write(d));
  p.on('error',error=>process.stderr.write(`[${service}] failed to start: ${error.message}\n`));
  procs.push(p);
  return p;
}

async function wait(url,timeout=10000){
  const started=Date.now();
  while(Date.now()-started<timeout){
    if(procs.some(p=>p.exitCode!==null)){
      throw new Error('A distributed-runtime fixture exited before becoming ready: '+url);
    }
    try{const r=await fetch(url);if(r.ok)return;}catch{}
    await new Promise(r=>setTimeout(r,100));
  }
  throw new Error('Timed out waiting for '+url);
}

async function stopChild(p){
  if(p.exitCode!==null||p.signalCode!==null)return;
  p.kill('SIGTERM');
  await Promise.race([
    new Promise(resolve=>p.once('exit',resolve)),
    new Promise(resolve=>setTimeout(resolve,1500))
  ]);
  if(p.exitCode===null&&p.signalCode===null){
    p.kill('SIGKILL');
    await Promise.race([
      new Promise(resolve=>p.once('exit',resolve)),
      new Promise(resolve=>setTimeout(resolve,1000))
    ]);
  }
}

try{
  // Every certification process gets independent ephemeral ports and trace files.
  // This prevents stale children or concurrent test files from colliding with
  // fixed localhost ports on a persistent self-hosted runner.
  const [riskPort,ledgerPort,gatewayPort]=await allocatePorts(3);
  const riskUrl=`http://127.0.0.1:${riskPort}`;
  const ledgerUrl=`http://127.0.0.1:${ledgerPort}`;
  const gatewayUrl=`http://127.0.0.1:${gatewayPort}`;

  start('risk-service',riskPort);
  await wait(riskUrl+'/health');
  start('ledger-service',ledgerPort);
  await wait(ledgerUrl+'/health');
  start('gateway',gatewayPort,{UPSTREAM:riskUrl,LEDGER:ledgerUrl});
  await wait(gatewayUrl+'/health');

  const response=await fetch(gatewayUrl+'/transfer',{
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
  await fs.mkdir(outputDir,{recursive:true});
  const reportTemp=path.join(outputDir,`.result-${process.pid}-${crypto.randomUUID()}.json`);
  await fs.writeFile(reportTemp,JSON.stringify(report,null,2)+'\n');
  await fs.rename(reportTemp,path.join(outputDir,'result.json'));
  console.log(JSON.stringify({status:report.status,traceId:report.traceId,spanCount:report.spanCount,services:report.services,connected:report.correlation.connected,noRawSecret:checks.noRawSecret,output:path.join(outputDir,'result.json')},null,2));
}finally{
  await Promise.all([...procs].reverse().map(stopChild));
  await fs.rm(workDir,{recursive:true,force:true});
}