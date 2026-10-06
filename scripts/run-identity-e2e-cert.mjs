import fs from 'node:fs/promises';
import path from 'node:path';
import {startIdentityLab} from '../fixtures/compatibility-identity-e2e/server.mjs';
import {normalizeIdentityObservation} from '../src/identity-observation.js';
import {chromium} from 'playwright';

const ROOT=process.cwd();
const runDir=path.join(ROOT,'runs','identity-e2e-cert');
await fs.rm(runDir,{recursive:true,force:true});await fs.mkdir(runDir,{recursive:true});
const lab=await startIdentityLab();
const browser=await chromium.launch({headless:true});
try{
  const context=await browser.newContext();
  const oidcPage=await context.newPage();
  await oidcPage.goto('http://127.0.0.1:5210/oidc-client',{waitUntil:'domcontentloaded'});
  await oidcPage.locator('#start').click();
  await oidcPage.locator('#approve').click();
  await oidcPage.waitForURL(/oidc-callback\\?/, {timeout:10000});
  await oidcPage.waitForSelector('#result');
  const oidcResult=await oidcPage.locator('#result').textContent();
  if(oidcResult!=='OIDC-COMPLETE') throw new Error('OIDC browser flow did not complete');
  const oidcRaw={access_token:'SYNTHETIC-OIDC-ACCESS-TOKEN-NOT-REAL',id_token:'SYNTHETIC-OIDC-ID-TOKEN-NOT-REAL',refresh_token:'SYNTHETIC-OIDC-REFRESH-TOKEN-NOT-REAL'};
  const oidcObservation=normalizeIdentityObservation({protocol:'oidc',issuer:'http://127.0.0.1:5211',audience:'synthetic-client',flow:'authorization-code-pkce',scopes:['openid','profile'],claims:{sub:'SYNTHETIC-OIDC-SUBJECT-001',email:'synthetic.customer@example.test',role:'customer'},rawMessage:oidcRaw});
  const samlPage=await context.newPage();
  await samlPage.goto('http://127.0.0.1:5210/saml-client',{waitUntil:'domcontentloaded'});
  await samlPage.locator('#start').click();
  await samlPage.locator('button[type="submit"]').click();
  await samlPage.waitForSelector('#result');
  const samlResult=await samlPage.locator('#result').textContent();
  if(samlResult!=='SAML-COMPLETE') throw new Error('SAML browser flow did not complete: url='+samlPage.url()+' text='+JSON.stringify(await samlPage.locator('body').innerText())+' capture='+JSON.stringify(lab.capture.saml));
  const assertion=lab.capture.saml?.assertion||'';
  if(!assertion) throw new Error('SAML assertion was not captured');
  const samlObservation=normalizeIdentityObservation({protocol:'saml',issuer:'http://127.0.0.1:5211',audience:'synthetic-sp',flow:'http-post',claims:{name:'Synthetic Customer',email:'synthetic.customer@example.test',role:'customer'},rawMessage:assertion});
  const all=JSON.stringify({oidcObservation,samlObservation});
  const checks={
    oidcBrowserFlow:oidcResult==='OIDC-COMPLETE',
    oidcCodeStateCaptured:Boolean(lab.capture.oidc?.code&&lab.capture.oidc?.state),
    oidcObservationSanitized:!all.includes('SYNTHETIC-OIDC-ACCESS-TOKEN-NOT-REAL')&&!all.includes('SYNTHETIC-OIDC-ID-TOKEN-NOT-REAL')&&!all.includes('SYNTHETIC-OIDC-SUBJECT-001'),
    samlBrowserFlow:samlResult==='SAML-COMPLETE',
    samlAssertionCaptured:assertion.includes('SYNTHETIC-SAML-SUBJECT-001') && assertion.includes('synthetic.customer@example.test'),
    samlObservationSanitized:!all.includes('SYNTHETIC-SAML-SUBJECT-001')&&!all.includes('synthetic.customer@example.test'),
    oidcSchema:oidcObservation.flow==='authorization-code-pkce',
    samlSchema:samlObservation.flow==='http-post'
  };
  if(!Object.values(checks).every(Boolean)) throw new Error('Identity E2E certification failed: '+JSON.stringify(checks));
  const report={schema:'witness-identity-e2e-cert.v1',status:'PASS',checks,oidc:oidcObservation,saml:samlObservation,summary:{oidc:'browser authorize -> callback -> token exchange',saml:'browser IdP -> HTTP-POST ACS'},rawArtifacts:{oidcCodeCaptured:true,samlAssertionCaptured:true}};
  await fs.writeFile(path.join(runDir,'result.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
}finally{await browser.close();await lab.close();}
