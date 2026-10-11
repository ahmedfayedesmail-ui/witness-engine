import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {chromium} from 'playwright';
import {scanApplication} from '../src/scanner.js';

const execFileAsync=promisify(execFile);
const ROOT=process.cwd();
const outputDir=path.join(ROOT,'runs','webrtc-cert');
const workDir=path.join(ROOT,'runs',`.webrtc-cert-${process.pid}-${crypto.randomUUID()}`);
const licenseDir=path.join(workDir,'license');
const grantPath=path.join(workDir,'grant.json');
await fs.mkdir(licenseDir,{recursive:true});

async function allocatePort(){
  const probe=net.createServer();
  await new Promise((resolve,reject)=>probe.once('error',reject).listen(0,'127.0.0.1',resolve));
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(()=>resolve()));
  return port;
}

async function stopChild(child){
  if(!child||child.exitCode!==null||child.signalCode!==null)return;
  child.kill('SIGTERM');
  await Promise.race([
    new Promise(resolve=>child.once('exit',resolve)),
    new Promise(resolve=>setTimeout(resolve,1500))
  ]);
  if(child.exitCode===null&&child.signalCode===null){
    child.kill('SIGKILL');
    await Promise.race([
      new Promise(resolve=>child.once('exit',resolve)),
      new Promise(resolve=>setTimeout(resolve,1000))
    ]);
  }
}

let browser;
let server;
let serverError=null;
try{
  // Isolate this local fixture from concurrent/stale runs on persistent runners.
  const port=await allocatePort();
  const baseUrl=`http://127.0.0.1:${port}`;
  await execFileAsync(process.execPath,[path.join(ROOT,'tests','create-ci-license.mjs'),licenseDir],{cwd:ROOT});
  await execFileAsync(process.execPath,[path.join(ROOT,'bin','witness.js'),'target','authorize-local','--url',baseUrl,'--repo',ROOT,'--output',grantPath],{cwd:ROOT});

  server=spawn(process.execPath,[path.join(ROOT,'fixtures','compatibility-webrtc','server.mjs')],{
    cwd:ROOT,env:{...process.env,PORT:String(port)},stdio:['ignore','pipe','pipe']
  });
  server.stdout.on('data',d=>process.stdout.write(d));
  server.stderr.on('data',d=>{serverError=(serverError||'')+String(d);process.stderr.write(d);});
  server.on('error',error=>{serverError=(serverError||'')+error.message;});

  const wait=async(url,timeout=10000)=>{
    const started=Date.now();
    while(Date.now()-started<timeout){
      if(server.exitCode!==null||serverError)throw new Error('WebRTC fixture failed to start: '+(serverError||`exit ${server.exitCode}`));
      try{const response=await fetch(url);if(response.ok)return;}catch{}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw new Error('Timed out waiting for '+url+(serverError?' ('+serverError+')':''));
  };
  await wait(baseUrl+'/');

  browser=await chromium.launch({headless:true,timeout:10000});
  const page=await browser.newPage();

  // The fixture performs asynchronous WebRTC setup after its HTML is parsed.
  // Commit confirms the response; an explicit browser-side readiness assertion
  // verifies the actual data-channel result without waiting on a long page-load milestone.
  await page.goto(baseUrl+'/',{waitUntil:'commit',timeout:10000});
  await page.waitForFunction(()=>typeof window.__witnessWebRtc?.connected==='boolean',{timeout:15000});
  const browserProof=await page.evaluate(()=>window.__witnessWebRtc);
  if(browserProof.connected!==true||browserProof.dataChannelOpen!==true){
    throw new Error('WebRTC browser fixture did not establish an open data channel: '+JSON.stringify(browserProof));
  }

  const scan=await scanApplication({
    url:baseUrl+'/',output:path.join(workDir,'scan'),repo:null,maxPages:2,
    personas:['guest'],allowSafeActions:false,allowPrivate:true,
    authorization:JSON.parse(await fs.readFile(grantPath,'utf8')),
    licenseFile:path.join(licenseDir,'license.json'),licensePublicKeyFile:path.join(licenseDir,'public.pem'),
    licenseRepoUrl:'https://github.com/ahmedfayedesmail-ui/witness-engine'
  });
  const checks={
    browserWebRtcConnected:browserProof.connected===true,
    dataChannelOpen:browserProof.dataChannelOpen===true,
    scanVisited:scan.summary.pagesVisited>0,
    noConfirmedFindings:scan.summary.confirmedFindings===0
  };
  if(!Object.values(checks).every(Boolean)) throw new Error('WebRTC certification failed: '+JSON.stringify({checks,browserProof,summary:scan.summary}));
  const report={schema:'witness-webrtc-cert.v1',status:'PASS',checks,browserProof,summary:scan.summary,scanRunId:scan.runId};
  await fs.mkdir(outputDir,{recursive:true});
  const reportTemp=path.join(outputDir,`.result-${process.pid}-${crypto.randomUUID()}.json`);
  await fs.writeFile(reportTemp,JSON.stringify(report,null,2)+'\n');
  await fs.rename(reportTemp,path.join(outputDir,'result.json'));
  console.log(JSON.stringify(report,null,2));
}finally{
  if(browser) await browser.close().catch(()=>{});
  await stopChild(server);
  await fs.rm(workDir,{recursive:true,force:true});
}