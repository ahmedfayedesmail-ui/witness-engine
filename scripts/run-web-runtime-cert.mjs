import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {scanApplication} from '../src/scanner.js';

const execFileAsync=promisify(execFile);
const ROOT=process.cwd();
const fixture=path.join(ROOT,'fixtures','compatibility-web-runtime','server.mjs');
const runDir=path.join(ROOT,'runs','web-runtime-cert');
const licenseDir=path.join(runDir,'license');
const grantPath=path.join(runDir,'grant.json');

await fs.rm(runDir,{recursive:true,force:true});
await fs.mkdir(licenseDir,{recursive:true});
await execFileAsync(process.execPath,[path.join(ROOT,'tests','create-ci-license.mjs'),licenseDir],{cwd:ROOT,maxBuffer:2*1024*1024});
await execFileAsync(process.execPath,[path.join(ROOT,'bin','witness.js'),'target','authorize-local','--url','http://127.0.0.1:5195','--repo',ROOT,'--output',grantPath],{cwd:ROOT,maxBuffer:2*1024*1024});

const server=spawn(process.execPath,[fixture],{cwd:ROOT,env:{...process.env,PORT:'5195'},stdio:['ignore','pipe','pipe']});
server.stdout.on('data',d=>process.stdout.write(d));
server.stderr.on('data',d=>process.stderr.write(d));

async function wait(url,timeout=10000){
  const started=Date.now();
  while(Date.now()-started<timeout){
    try{const r=await fetch(url);if(r.ok)return;}catch{}
    await new Promise(r=>setTimeout(r,100));
  }
  throw new Error('timeout waiting for '+url);
}

try{
  await wait('http://127.0.0.1:5195/');
  const result=await scanApplication({
    url:'http://127.0.0.1:5195/',
    output:path.join(runDir,'scan'),
    repo:null,
    maxPages:4,
    personas:['guest'],
    allowSafeActions:false,
    allowPrivate:true,
    authorization:JSON.parse(await fs.readFile(grantPath,'utf8')),
    licenseFile:path.join(licenseDir,'license.json'),
    licensePublicKeyFile:path.join(licenseDir,'public.pem'),
    licenseRepoUrl:'https://github.com/ahmedfayedesmail-ui/witness-engine'
  });
  const all=JSON.stringify(result);
  const socketRecords=result.pages.flatMap(p=>p.websockets||[]);
  const swRecords=result.pages.map(p=>p.serviceWorkers||{}).filter(x=>x.available);
  const checks={
    pagesObserved:result.summary.pagesVisited>0,
    websocketObserved:socketRecords.some(x=>x.endpoint.endsWith('/socket')&&x.queryPresent===true&&x.framesReceived>=1),
    serviceWorkerObserved:swRecords.some(x=>x.controller&&x.registrations.some(r=>r.controlled===true&&r.state==='activated')),
    serviceWorkerRegistrations:swRecords.some(x=>x.registrations.length>=1),
    noWebSocketSecret:!all.includes('SYNTHETIC-WEBSOCKET-SECRET-NOT-REAL'),
    noServiceWorkerSecret:!all.includes('SYNTHETIC-SERVICE-WORKER-SECRET-NOT-REAL'),
    noConfirmedFindings:result.summary.confirmedFindings===0
  };
  if(!Object.values(checks).every(Boolean)) throw new Error('Web runtime certification failed: '+JSON.stringify(checks));
  const report={schema:'witness-web-runtime-cert.v1',status:'PASS',checks,websockets:socketRecords,serviceWorkers:swRecords,summary:result.summary,scanRunId:result.runId};
  await fs.writeFile(path.join(runDir,'result.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
}finally{try{server.kill();}catch{}}
