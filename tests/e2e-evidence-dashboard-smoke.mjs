import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createEvidenceStore } from '../src/evidence.js';
import { startDashboard } from '../src/dashboard.js';
import { chromium } from 'playwright';

const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'witness-evidence-ui-'));
const runDir=path.join(workspace,'runs','browser-smoke-run');
const store=await createEvidenceStore(runDir,{runId:'run-browser-smoke',startUrl:'http://fixture.test'});
await store.append('scan.started',{mode:'full'});
await store.append('finding.confirmed',{code:'JOURNEY-001'});
await store.finalize({status:'complete'});
await fs.writeFile(path.join(runDir,'result.json'),JSON.stringify({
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
},null,2));

const {server}=await startDashboard({host:'127.0.0.1',port:0,workspace});
const port=server.address().port;
const browser=await chromium.launch({headless:true});
try{
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  await page.goto(`http://127.0.0.1:${port}/evidence`,{waitUntil:'domcontentloaded',timeout:15000});
  await page.getByRole('heading',{name:'WITNESS — Evidence Dashboard'}).waitFor();
  const runButton=page.locator('button.run').first();
  await runButton.waitFor({state:'visible',timeout:15000});
  if(!(await runButton.innerText()).includes('run-browser-smoke')) throw new Error('Evidence Dashboard did not render the expected run.');
  await runButton.click();
  await page.getByText('Evidence chain:').waitFor({timeout:15000});
  const body=await page.locator('body').innerText();
  if(!body.includes('VALID')) throw new Error('Evidence Dashboard did not show VALID chain status.');
  if(!body.includes('JOURNEY-001')) throw new Error('Evidence Dashboard did not render the finding.');
  console.log(JSON.stringify({smoke:'PASS',dashboard:true,evidenceChain:'VALID',finding:'JOURNEY-001'}));
} finally {
  await browser.close();
  server.close();
}
