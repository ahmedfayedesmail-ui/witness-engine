import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {chromium} from 'playwright';
import {scanApplication} from '../src/scanner.js';

const execFileAsync=promisify(execFile);
const ROOT=process.cwd();
const runDir=path.join(ROOT,'runs','webrtc-cert');
const licenseDir=path.join(runDir,'license');
const grantPath=path.join(runDir,'grant.json');
await fs.rm(runDir,{recursive:true,force:true});
await fs.mkdir(licenseDir,{recursive:true});
await execFileAsync(process.execPath,[path.join(ROOT,'tests','create-ci-license.mjs'),licenseDir],{cwd:ROOT});
await execFileAsync(process.execPath,[path.join(ROOT,'bin','witness.js'),'target','authorize-local','--url','http://127.0.0.1:5196','--repo',ROOT,'--output',grantPath],{cwd:ROOT});

const server=spawn(process.execPath,[path.join(ROOT,'fixtures','compatibility-webrtc','server.mjs')],{cwd:ROOT,env:{...process.env,PORT:'5196'},stdio:['ignore','pipe','pipe']});
server.stdout.on('data',d=>process.stdout.write(d));
server.stderr.on('data',d=>process.stderr.write(d));
const wait=async(url,timeout=10000)=>{const t=Date.now();while(Date.now()-t<timeout){try{if((await fetch(url)).ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw new Error('timeout waiting for '+url);};

const browser=await chromium.launch({headless:true});
try{
  await wait('http://127.0.0.1:5196/');
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:5196/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.__witnessWebRtc?.connected===true,{timeout:15000});
  const browserProof=await page.evaluate(()=>window.__witnessWebRtc);
  const scan=await scanApplication({
    url:'http://127.0.0.1:5196/',output:path.join(runDir,'scan'),repo:null,maxPages:2,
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
  if(!Object.values(checks).every(Boolean)) throw new Error('WebRTC certification failed: '+JSON.stringify(checks));
  const report={schema:'witness-webrtc-cert.v1',status:'PASS',checks,browserProof,summary:scan.summary,scanRunId:scan.runId};
  await fs.writeFile(path.join(runDir,'result.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
}finally{await browser.close();try{server.kill();}catch{}}
