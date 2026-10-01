import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { chromium } from 'playwright';
import { startDashboard } from '../src/dashboard.js';
import { LicenseAuthority, createMemoryAuthorityStore } from '../services/license-authority/core.js';
import { createLicenseSigningBytes } from '../src/license.js';
import { OWNER_AUTH_SCHEMA, createOwnerAuthorizationSigningBytes } from '../src/owner-authorization.js';

function createKeyProvider(privateKey) {
  return Object.freeze({
    async getSigner({purpose} = {}) {
      assert.equal(purpose, 'license-lease');
      return Object.freeze({
        kid: 'ci-authority-key',
        async sign(bytes) {
          return crypto.sign(null, bytes, privateKey).toString('base64url');
        }
      });
    }
  });
}

function createOwnerGrant(privateKey) {
  const grant = {
    schema: OWNER_AUTH_SCHEMA,
    kid: 'ci-owner-key',
    payload: {
      grantId: 'owner-ci-grant',
      subject: 'owner:ci',
      audience: 'witness-authority',
      issuedAt: new Date(Date.now() - 60_000).toISOString(),
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      scopes: ['license:issue', 'manual-override', 'perpetual-license'],
      nonce: 'ci-owner-nonce'
    },
    signature: ''
  };
  grant.signature = crypto.sign(
    null,
    createOwnerAuthorizationSigningBytes(grant),
    privateKey
  ).toString('base64url');
  return grant;
}

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-owner-ui-'));
  const licenseDir = path.join(root, 'license');
  await fs.mkdir(licenseDir, {recursive:true});

  const authorityPair = crypto.generateKeyPairSync('ed25519');
  const ownerPair = crypto.generateKeyPairSync('ed25519');
  const signingEnvelope = {
    schema:'witness-license.v1',
    kid:'ci-dashboard',
    payload:{
      licenseId:'ci-dashboard-license',
      customerId:'ci-dashboard',
      plan:'enterprise-shield',
      repoUrl:'https://github.com/example/witness-engine',
      issuedAt:new Date(Date.now()-60_000).toISOString(),
      notBefore:new Date(Date.now()-60_000).toISOString(),
      expiresAt:new Date(Date.now()+3_600_000).toISOString(),
      features:['full-scan','auto-generation','multi-persona-collision','evidence-dashboard','cross-origin-observation'],
      status:'active'
    },
    signature:''
  };
  signingEnvelope.signature=crypto.sign(null,createLicenseSigningBytes(signingEnvelope),authorityPair.privateKey).toString('base64url');
  const licenseFile=path.join(licenseDir,'license.json');
  const publicKeyFile=path.join(licenseDir,'public.pem');
  await fs.writeFile(licenseFile,JSON.stringify(signingEnvelope,null,2),{mode:0o600});
  await fs.writeFile(publicKeyFile,authorityPair.publicKey.export({format:'pem',type:'spki'}),{mode:0o600});

  const authority = new LicenseAuthority({
    store:createMemoryAuthorityStore(),
    keyProvider:createKeyProvider(authorityPair.privateKey)
  });
  const ownerGrant=createOwnerGrant(ownerPair.privateKey);

  const workspace=path.join(root,'workspace');
  const {server,url}=await startDashboard({
    host:'127.0.0.1',
    port:0,
    workspace,
    licenseFile,
    licensePublicKeyFile: publicKeyFile,
    licenseRepoUrl:'https://github.com/example/witness-engine',
    ownerControl:{
      authority,
      ownerPublicKeys:{'ci-owner-key':ownerPair.publicKey.export({format:'pem',type:'spki'})}
    }
  });

  const browser=await chromium.launch({headless:true});
  try {
    const page=await browser.newPage();
    const pageErrors=[];
    page.on('pageerror',(error)=>pageErrors.push(error.message));
    const consoleErrors=[];
    page.on('console',(message)=>{if(message.type()==='error')consoleErrors.push(message.text());});
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await assert.equal(await page.locator('h2', {hasText:'Owner Commercial Control'}).count(), 1);
    await page.fill('#ownerCustomer','customer-ui-001');
    await page.fill('#ownerRepo','https://github.com/example/acme-app');
    await page.selectOption('#ownerPlan','free');
    await page.fill('#ownerExpires','+30d');
    await page.fill('#ownerGrant',JSON.stringify(ownerGrant));
    const healthBefore=await page.evaluate(()=>fetch('/api/health').then(r=>r.json()));
    assert.equal(healthBefore.ownerControl,true);
    assert.equal(await page.evaluate(()=>typeof window.issueFree),'function', 'issueFree must be wired in the browser');
    assert.equal(await page.evaluate(()=>typeof window.issueOwner),'function', 'issueOwner must be wired in the browser');

    await page.getByRole('button',{name:'Generate Free Lease'}).click();
    await page.waitForTimeout(250);
    assert.deepEqual(pageErrors,[], 'Owner Control page must not emit page errors');
    await page.locator('#ownerStatus').waitFor({state:'visible'});
    await assert.match(await page.locator('#ownerStatus').textContent(),/MANUAL_OVERRIDE/);
    await assert.equal(await page.locator('#ownerDownloadLink').count(),1);
    assert.equal(await page.locator('#ownerDownloadLink').getAttribute('download'),'license.json');
    const downloadHref=await page.locator('#ownerDownloadLink').getAttribute('href');
    assert.ok(downloadHref?.startsWith('blob:'));
    const downloadedLicense=await page.evaluate(async () => {
      const href=document.querySelector('#ownerDownloadLink').href;
      const response=await fetch(href);
      if(!response.ok) throw new Error('blob fetch failed');
      return response.json();
    });
    assert.equal(await page.locator('#ownerDownloadLink').getAttribute('download'),'license.json');
    assert.equal(downloadedLicense.schema,'witness-license.v1');
    assert.equal(downloadedLicense.payload.plan,'free');
    assert.equal(downloadedLicense.payload.status,'active');
    assert.equal(downloadedLicense.payload.extensions.commercial.billingStatus,'MANUAL_OVERRIDE');

    const status=await page.locator('#ownerStatus').textContent();
    assert.match(status,/MANUAL_OVERRIDE/);

    const health=await page.evaluate(()=>fetch('/api/health').then(r=>r.json()));
    assert.equal(health.ownerControl,true);
  } finally {
    await browser.close();
    server.close();
    await fs.rm(root,{recursive:true,force:true});
  }

  console.log(JSON.stringify({smoke:'PASS',ownerControl:true,licenseLink:'VERIFIED',licenseBlob:'VERIFIED',plan:'free',billingStatus:'MANUAL_OVERRIDE'},null,2));
}

main().catch((error)=>{console.error(error);process.exit(1);});
