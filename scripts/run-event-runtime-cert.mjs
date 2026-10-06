import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {normalizeEventObservation} from '../src/event-observation.js';

const execFileAsync=promisify(execFile);
const ROOT=process.cwd();
const dir=path.join(ROOT,'fixtures','compatibility-event-runtime');
const runDir=path.join(ROOT,'runs','event-runtime-cert');
await fs.rm(runDir,{recursive:true,force:true});await fs.mkdir(runDir,{recursive:true});
const capture=path.join(runDir,'event.json');
const procs=[];
const start=(file,env)=>{const p=spawn(process.execPath,[path.join(dir,file)],{cwd:ROOT,env:{...process.env,...env},stdio:['ignore','pipe','pipe']});p.stdout.on('data',d=>process.stdout.write(d));p.stderr.on('data',d=>process.stderr.write(d));procs.push(p);return p;};
async function waitFile(file,timeout=10000){const started=Date.now();while(Date.now()-started<timeout){try{await fs.access(file);return;}catch{}await new Promise(r=>setTimeout(r,100));}throw new Error('Timed out waiting for '+file);}
try{
  start('broker.mjs',{PORT:'5220'});
  await new Promise(r=>setTimeout(r,200));
  start('consumer.mjs',{PORT:'5220',OUT:capture});
  await new Promise(r=>setTimeout(r,200));
  start('producer.mjs',{PORT:'5220',TRACE_ID:'trace-event-runtime-001'});
  await waitFile(capture);
  const raw=JSON.parse(await fs.readFile(capture,'utf8'));
  if(raw.topic!=='payments.completed'||raw.eventType!=='payment.completed.v1'||raw.messageId!=='msg-event-runtime-001'||raw.traceId!=='trace-event-runtime-001') throw new Error('Event runtime metadata incomplete');
  const normalized=normalizeEventObservation({broker:raw.broker,topic:raw.topic,eventType:raw.eventType,messageId:raw.messageId,traceId:raw.traceId,headers:{},payload:raw.payload});
  const serialized=JSON.stringify(normalized);
  const checks={delivered:true,metadataComplete:normalized.topic==='payments.completed'&&normalized.eventType==='payment.completed.v1'&&normalized.messageId==='msg-event-runtime-001'&&normalized.traceId==='trace-event-runtime-001',payloadPresent:normalized.payload.present===true,payloadHashed:normalized.payload.sha256?.length===64,noSecretRetention:!serialized.includes('SYNTHETIC-EVENT-SECRET-NOT-REAL'),customerIdentifierNotRetained:!serialized.includes('SYNTHETIC-CUSTOMER-001')};
  if(!Object.values(checks).every(Boolean)) throw new Error('Event runtime certification failed: '+JSON.stringify(checks));
  const report={schema:'witness-event-runtime-cert.v1',status:'PASS',checks,observation:normalized};
  await fs.writeFile(path.join(runDir,'result.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
}finally{for(const p of procs){try{p.kill();}catch{}}}
