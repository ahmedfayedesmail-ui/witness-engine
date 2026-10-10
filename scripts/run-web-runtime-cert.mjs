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
const server=spawn(process.execPath,[fixture],{cwd:ROOT,env:{...process.env,PORT:'0'},stdio:['ignore','pipe','pipe']});
let readyBuffer='';
const serverReady=new Promise((resolve,reject)=>{
  const onStdout=d=>{
    const text=String(d);
    process.stdout.write(text);
    readyBuffer+=text;
    const match=readyBuffer.match(/web-runtime fixture (\d+) ready/);
    if(match) resolve(Number(match[1]));
    if(readyBuffer.length>20000) readyBuffer=readyBuffer.slice(-20000);
  };
  server.stdout.on('data',onStdout);
  server.once('error',reject);
});
server.stderr.on('data',d=>process.stderr.write(d));
const port=await Promise.race([
  serverReady,
  new Promise((_,reject)=>setTimeout(()=>reject(new Error('timeout waiting for fixture readiness')),10000))
]);
const startUrl='http://127.0.0.1:'+port+'/';
await execFileAsync(process.execPath,[path.join(ROOT,'bin','witness.js'),'target','authorize-local','--url',startUrl,'--repo',ROOT,'--output',grantPath],{cwd:ROOT,maxBuffer:2*1024*1024});

async function wait(url,timeout=10000){
  const started=Date.now();
  while(Date.now()-started<timeout){
    try{const r=await fetch(url);if(r.ok)return;}catch{}
    await new Promise(r=>setTimeout(r,100));
  }
  throw new Error('timeout waiting for '+url);
}

try{
  await wait(startUrl);
  const result=await scanApplication({
    url:startUrl,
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
  if(!Object.values(checks).every(Boolean)) {
    const safePath=value=>{try{return new URL(String(value||'')).pathname;}catch{return String(value||'').slice(0,160);}};
    const safeDiagnosticError=value=>String(value||'')
      .replace(/https?:\/\/[^\s"'<>]+/gi,raw=>{
        try{const u=new URL(raw);return u.origin+u.pathname;}catch{return '[URL]';}
      })
      .replace(/([?&][^=&#\s]+)=([^&#\s]*)/g,'$1=[REDACTED]')
      .replace(/\bBearer\s+[^\s]+/gi,'Bearer [REDACTED]')
      .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{12,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,})\b/gi,'[REDACTED]')
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,'[REDACTED]')
      .slice(0,500);
    const safeFindings=(result.findings||[]).map(f=>({
      code:f.code||'unknown',
      severity:f.severity||'unknown',
      title:f.title||'',
      path:safePath(f.page),
      persona:f.persona||null,
      confidence:f.confidence||null,
      error:safeDiagnosticError(f.evidence?.error||'')
    }));
    const pageDiagnostics=(result.pages||[]).map(p=>({
      path:safePath(p.url),
      state:p.state||'unknown',
      pageErrorCount:(p.pageErrors||[]).length,
      consoleErrorCount:(p.consoleErrors||[]).length,
      failedRequestCount:(p.failedRequests||[]).length,
      horizontalOverflow:p.documentOverflow?.overflowX||0
    }));
    const failure={checks,summary:result.summary,findings:safeFindings,pageDiagnostics};
    await fs.writeFile(path.join(runDir,'failure-diagnostics.json'),JSON.stringify(failure,null,2)+'\\n');
    throw new Error('Web runtime certification failed: '+JSON.stringify(failure));
  }
  const report={schema:'witness-web-runtime-cert.v1',status:'PASS',checks,websockets:socketRecords,serviceWorkers:swRecords,summary:result.summary,scanRunId:result.runId,startUrl,fixturePort:port};
  await fs.writeFile(path.join(runDir,'result.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
}finally{try{server.kill();}catch{}}
