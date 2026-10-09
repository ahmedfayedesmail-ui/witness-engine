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
  function boundedText(value, limit=160){
    return String(value??'').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,limit);
  }
  function safePagePath(value){
    try{return new URL(String(value??''),startUrl).pathname.slice(0,240)||'/';}catch{return '/';}
  }
  function safeErrorSummary(value){
    let message=String(value??'unknown error');
    message=message.replace(/\b(?:https?|wss?):\/\/[^\s"'<>]+/gi,'[redacted-url]');
    message=message.replace(/\b(?:token|secret|password|authorization|api[_-]?key)\b\s*[:=]\s*[^\s,;]+/gi,'[redacted-credential]');
    message=message.replace(/\b127\.0\.0\.1:\d+\b/g,'127.0.0.1:[port]');
    message=message.replace(/\?[^\s"'<>]*/g,'?[redacted-query]');
    return boundedText(message,240);
  }
  function safeFinding(finding){
    const evidence=finding?.evidence&&typeof finding.evidence==='object'?finding.evidence:{};
    const safe={
      code:boundedText(finding?.code,80)||'unknown',
      severity:boundedText(finding?.severity,24)||'unknown',
      title:boundedText(finding?.title,160)||'Untitled finding',
      pagePath:safePagePath(finding?.page??finding?.url),
      evidenceKeys:Object.keys(evidence).slice(0,40).map(key=>boundedText(key,80))
    };
    if(typeof evidence.error==='string') safe.errorSummary=safeErrorSummary(evidence.error);
    return safe;
  }
  function safeSummary(summary){
    const safeNumber=value=>Number.isFinite(Number(value))?Number(value):0;
    return {
      pagesVisited:safeNumber(summary?.pagesVisited),
      routesDiscovered:safeNumber(summary?.routesDiscovered),
      actionsInventoried:safeNumber(summary?.actionsInventoried),
      safeActionsExecuted:safeNumber(summary?.safeActionsExecuted),
      confirmedFindings:safeNumber(summary?.confirmedFindings),
      high:safeNumber(summary?.high),
      medium:safeNumber(summary?.medium),
      low:safeNumber(summary?.low),
      blockedCount:Array.isArray(summary?.blocked)?summary.blocked.length:0
    };
  }
  if(!Object.values(checks).every(Boolean)){
    const failureReport={
      schema:'witness-web-runtime-cert-failure.v1',
      status:'FAIL',
      failure:'CERTIFICATION_CHECKS_FAILED',
      scanRunId:boundedText(result.runId,100),
      checks,
      summary:safeSummary(result.summary),
      findingCount:Array.isArray(result.findings)?result.findings.length:0,
      findings:(Array.isArray(result.findings)?result.findings:[]).slice(0,30).map(safeFinding)
    };
    const encoded=JSON.stringify(failureReport,null,2)+'\n';
    await fs.writeFile(path.join(runDir,'failure.json'),encoded);
    await fs.writeFile(path.join(runDir,'result.json'),encoded);
    console.error('[web-runtime-cert] sanitized failure diagnostics '+JSON.stringify(failureReport));
    throw new Error('Web runtime certification failed: '+JSON.stringify(checks));
  }
  const report={schema:'witness-web-runtime-cert.v1',status:'PASS',checks,websockets:socketRecords,serviceWorkers:swRecords,summary:result.summary,scanRunId:result.runId,startUrl,fixturePort:port};
  await fs.writeFile(path.join(runDir,'result.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
}finally{try{server.kill();}catch{}}
