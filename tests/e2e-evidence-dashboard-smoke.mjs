import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createEvidenceStore } from '../src/evidence.js';
import { startDashboard } from '../src/dashboard.js';
import { chromium } from 'playwright';
import crypto from 'node:crypto';
import { createLicenseSigningBytes } from '../src/license.js';
import { PLAN_FEATURES } from '../src/entitlements.js';

const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'witness-evidence-ui-'));
const runDir=path.join(workspace,'runs','browser-smoke-run');
const store=await createEvidenceStore(runDir,{runId:'run-browser-smoke',startUrl:'http://fixture.test'});
await store.append('scan.started',{mode:'full'});
await store.append('finding.confirmed',{code:'JOURNEY-001'});
const resultJson=JSON.stringify({
  schema:'witness-scan.v5',
  runId:'run-browser-smoke',
  mode:'full',
  authorization:{authorized:true,target:{origin:'http://fixture.test'}},
  personas:['guest'],
  summary:{
    pagesVisited:1,statesObserved:1,actionsInventoried:2,safeActionsExecuted:1,
    confirmedFindings:1,businessTruthChecks:0,businessTruthContradictions:0,
    high:0,medium:1,low:0,blocked:[]
  },
  findings:[{
    code:'JOURNEY-001',severity:'medium',confidence:'confirmed',
    title:'Safe navigation does not cleanly support user re-entry',
    page:'/dashboard',persona:'guest',evidence:{browserSmoke:true}
  }]
},null,2);
await fs.writeFile(path.join(runDir,'result.json'),resultJson);
await store.finalize({status:'complete',resultSha256:crypto.createHash('sha256').update(resultJson).digest('hex')});

const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
const license={schema:'witness-license.v1',kid:'dashboard-ephemeral',payload:{licenseId:'lic_dashboard_ephemeral',customerId:'customer_dashboard',plan:'enterprise-shield',repoUrl:'https://github.com/example/witness-dashboard-fixture',issuedAt:new Date(Date.now()-60_000).toISOString(),notBefore:new Date(Date.now()-60_000).toISOString(),expiresAt:new Date(Date.now()+86_400_000).toISOString(),features:[...PLAN_FEATURES['enterprise-shield']],status:'active'},signature:''};
license.signature=crypto.sign(null,createLicenseSigningBytes(license),privateKey).toString('base64url');
const licenseFile=path.join(workspace,'license.json');
const publicKeyFile=path.join(workspace,'public.pem');
await fs.writeFile(licenseFile,JSON.stringify(license,null,2),{mode:0o600});
await fs.writeFile(publicKeyFile,publicKey.export({type:'spki',format:'pem'}),{mode:0o600});
const {server}=await startDashboard({host:'127.0.0.1',port:0,workspace,licenseFile,licensePublicKeyFile:publicKeyFile,licenseRepoUrl:'https://github.com/example/witness-dashboard-fixture'});
const port=server.address().port;
const browser=await chromium.launch({headless:true});
try{
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  const browserErrors=[];
  page.on('pageerror',e=>browserErrors.push('pageerror: '+String(e?.message||e)));
  page.on('console',m=>{if(m.type()==='error') browserErrors.push('console: '+m.text());});
  const base=`http://127.0.0.1:${port}`;
  const apiResponse=await page.request.get(base+'/api/evidence/runs');
  if(!apiResponse.ok()) throw new Error('Evidence Dashboard run API returned HTTP '+apiResponse.status());
  const apiRuns=await apiResponse.json();
  if(apiRuns.length!==1) throw new Error('Evidence Dashboard run API expected one run, got '+apiRuns.length);
  const response=await page.goto(base+'/evidence?run='+encodeURIComponent(apiRuns[0].id),{waitUntil:'domcontentloaded',timeout:15000});
  if(!response?.ok()) throw new Error('Evidence Dashboard page returned HTTP '+response?.status());
  await page.getByRole('heading',{name:'WITNESS — Evidence Dashboard'}).waitFor({timeout:15000});
  await page.getByRole('heading',{name:'run-browser-smoke'}).waitFor({timeout:15000});
  const body=await page.locator('body').innerText();
  if(!body.includes('Evidence chain:')) throw new Error('Evidence Dashboard did not render evidence chain status.\n'+browserErrors.join('\n'));
  if(!body.includes('VALID')) throw new Error('Evidence Dashboard evidence chain is not VALID.\n'+browserErrors.join('\n'));
  if(!body.includes('JOURNEY-001')) throw new Error('Evidence Dashboard did not render the finding.\n'+browserErrors.join('\n'));
  if(browserErrors.length) throw new Error('Browser errors: '+browserErrors.join('\n'));
  console.log(JSON.stringify({smoke:'PASS',dashboard:true,evidenceChain:'VALID',finding:'JOURNEY-001'}));
} finally {
  await browser.close();
  server.close();
}
