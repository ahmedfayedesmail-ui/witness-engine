import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {scanApplication} from '../src/scanner.js';
import {normalizeDistributedTrace,correlateTrace} from '../src/distributed-observation.js';

const execFileAsync=promisify(execFile);
const ROOT=process.cwd();
const fixture=path.join(ROOT,'fixtures','compatibility-cross-origin','server.mjs');
const runDir=process.env.WITNESS_CROSS_ORIGIN_CERT_RUN_DIR || path.join(ROOT,'runs','cross-origin-distributed-cert');
const licenseDir=path.join(runDir,'license');
const grantPath=path.join(runDir,'grant.json');
const tracePath=path.join(runDir,'runtime-trace.json');
await fs.rm(runDir,{recursive:true,force:true});
await fs.mkdir(licenseDir,{recursive:true});
await execFileAsync(process.execPath,[path.join(ROOT,'tests','create-ci-license.mjs'),licenseDir],{cwd:ROOT,maxBuffer:2*1024*1024});
await execFileAsync(process.execPath,[path.join(ROOT,'bin','witness.js'),'target','authorize-local','--url','http://127.0.0.1:5200','--repo',ROOT,'--output',grantPath],{cwd:ROOT,maxBuffer:2*1024*1024});

const procs=[];
function start(role,port,extra={}){const p=spawn(process.execPath,[fixture],{cwd:ROOT,env:{...process.env,ROLE:role,PORT:String(port),TRACE_FILE:tracePath,RISK_URL:'http://127.0.0.1:5202',...extra},stdio:['ignore','pipe','pipe']});p.stdout.on('data',d=>process.stdout.write(d));p.stderr.on('data',d=>process.stderr.write(d));procs.push(p);}
async function wait(url,timeout=10000){const started=Date.now();while(Date.now()-started<timeout){try{const r=await fetch(url);if(r.ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw new Error('timeout waiting for '+url);}
try{
  start('risk',5202);
  await wait('http://127.0.0.1:5202/health');
  start('gateway',5201,{TRACE_ID:'trace-cross-origin-001'});
  await wait('http://127.0.0.1:5201/health');
  start('web',5200);
  await wait('http://127.0.0.1:5200/checkout');

  process.env.WITNESS_TEST_AUTH='Bearer SYNTHETIC-CROSS-ORIGIN-AUTH-NOT-REAL';
  const truth=[{
    id:'cross-origin-payment-state',
    title:'Cross-origin payment state',
    severity:'high',
    browser:{successPattern:'Payment successful'},
    api:{
      method:'GET',
      path:'http://127.0.0.1:5201/state',
      expectStatus:200,
      observation:{mode:'cross-origin',allowedOrigins:['http://127.0.0.1:5201'],headersFromEnv:{Authorization:'WITNESS_TEST_AUTH'}}
    },
    state:{assertions:[{path:'payment_status',equals:'paid'},{path:'status',equals:'paid'}]}
  }];
  const result=await scanApplication({
    url:'http://127.0.0.1:5200/checkout',
    output:path.join(runDir,'scan'),
    repo:null,
    maxPages:1,
    personas:['guest'],
    allowSafeActions:false,
    allowPrivate:true,
    authorization:JSON.parse(await fs.readFile(grantPath,'utf8')),
    licenseFile:path.join(licenseDir,'license.json'),
    licensePublicKeyFile:path.join(licenseDir,'public.pem'),
    licenseRepoUrl:'https://github.com/ahmedfayedesmail-ui/witness-engine',
    businessTruth:truth
  });
  delete process.env.WITNESS_TEST_AUTH;

  const pageTruth=result.businessTruth.find(x=>x.checkId==='cross-origin-payment-state');
  if(!pageTruth) throw new Error('Cross-origin truth observation missing');
  const trace=JSON.parse(await fs.readFile(tracePath,'utf8'));
  const observation=normalizeDistributedTrace(trace);
  const correlation=correlateTrace(observation.spans);
  const all=JSON.stringify({result,pageTruth,observation});
  const checks={
    crossOriginTruth:pageTruth.verdict==='CONSISTENT',
    crossOriginMode:pageTruth.api.observation.mode==='cross-origin',
    explicitOrigin:pageTruth.api.observation.allowedOrigin===true,
    authHeaderNameOnly:pageTruth.api.observation.headerNames.includes('Authorization') && !JSON.stringify(pageTruth).includes('SYNTHETIC-CROSS-ORIGIN-AUTH-NOT-REAL'),
    credentialsOmitted:pageTruth.api.observation.allowedOrigin===true,
    connectedTrace:correlation.connected,
    serviceCount:observation.spanCount===2,
    noRawAuthInDistributedEvidence:!all.includes('SYNTHETIC-CROSS-ORIGIN-AUTH-NOT-REAL'),
    noConfirmedFindings:result.summary.confirmedFindings===0
  };
  if(!Object.values(checks).every(Boolean)) throw new Error('Cross-origin distributed certification failed: '+JSON.stringify(checks));
  const report={schema:'witness-cross-origin-distributed-cert.v1',status:'PASS',checks,truthObservation:pageTruth,distributed:{schema:observation.schema,traceId:observation.traceId,spanCount:observation.spanCount,services:observation.services,correlation},scanRunId:result.runId,summary:result.summary};
  await fs.writeFile(path.join(runDir,'result.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
}finally{for(const p of procs){try{p.kill();}catch{}}}
