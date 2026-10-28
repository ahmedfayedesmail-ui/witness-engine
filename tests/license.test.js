import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import {
  LICENSE_EXIT_CODE,
  WitnessLicenseError,
  assertValidLicense,
  createLicenseSigningBytes,
  loadLicensePublicKeys,
  normalizeRepositoryUrl,
  readLicenseFile,
  resolveRepositoryUrl,
  verifyLicense
} from '../src/license.js';

// These tests sign licenses with keys they generate, which only development mode accepts.
process.env.WITNESS_UNLICENSED_DEV = '1';

const execFileAsync = promisify(execFile);

function signedLicense({privateKey, repoUrl='https://github.com/example/acme-app', overrides={}}) {
  const base = {
    licenseId: 'lic_test_001',
    customerId: 'customer_test',
    plan: 'pro',
    repoUrl,
    issuedAt: '2026-10-01T00:00:00.000Z',
    notBefore: '2026-10-01T00:00:00.000Z',
    expiresAt: '2026-11-01T00:00:00.000Z',
    features: ['scan', 'evidence'],
    status: 'active'
  };
  const payload = {...base, ...overrides};
  const envelope = {schema:'witness-license.v1',kid:'test-key-1',payload,signature:''};
  envelope.signature = crypto.sign(null, createLicenseSigningBytes(envelope), privateKey).toString('base64url');
  return envelope;
}

async function gitRepoWithOrigin(remote='git@github.com:Example/Acme-App.git') {
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(),'witness-license-repo-'));
  await execFileAsync('git',['init','-q'],{cwd:repoDir});
  await execFileAsync('git',['remote','add','origin',remote],{cwd:repoDir});
  return repoDir;
}

test('normalizes canonical GitHub repository URLs and git remotes',()=>{
  assert.equal(normalizeRepositoryUrl('https://github.com/Example/Acme-App.git'),'https://github.com/example/acme-app');
  assert.equal(normalizeRepositoryUrl('git+https://github.com/Example/Acme-App/'),'https://github.com/example/acme-app');
  assert.equal(normalizeRepositoryUrl('git@github.com:Example/Acme-App.git'),'https://github.com/example/acme-app');
  assert.equal(normalizeRepositoryUrl('ssh://git@github.com/Example/Acme-App.git'),'https://github.com/example/acme-app');
  assert.throws(()=>normalizeRepositoryUrl('http://github.com/example/acme-app'), WitnessLicenseError);
  assert.throws(()=>normalizeRepositoryUrl('https://github.com/example/acme-app?x=1'), WitnessLicenseError);
  assert.throws(()=>normalizeRepositoryUrl('https://github.com/example/acme-app/extra'), WitnessLicenseError);
});

test('valid signed license verifies locally against the exact normalized repository',()=>{
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
  const license=signedLicense({privateKey});
  const result=verifyLicense(license,{publicKeys:{'test-key-1':publicKey},repoUrl:'https://github.com/EXAMPLE/ACME-APP.git',requiredFeatures:['scan']});
  assert.equal(result.valid,true);
  assert.equal(result.plan,'pro');
  assert.equal(result.repoUrl,'https://github.com/example/acme-app');
  assert.deepEqual(result.features,['scan','evidence']);
});

test('tampering, unknown key ids, and invalid status fail closed',()=>{
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
  const license=signedLicense({privateKey});
  const tampered={...license,payload:{...license.payload,plan:'enterprise-shield'}};
  assert.throws(()=>verifyLicense(tampered,{publicKeys:{'test-key-1':publicKey},repoUrl:license.payload.repoUrl}), (e)=>e.code==='LICENSE_SIGNATURE_INVALID');
  assert.throws(()=>verifyLicense(license,{publicKeys:{'other-key':publicKey},repoUrl:license.payload.repoUrl}), (e)=>e.code==='LICENSE_KEY_ID_UNKNOWN');
  const suspended=signedLicense({privateKey,overrides:{status:'suspended'}});
  assert.throws(()=>verifyLicense(suspended,{publicKeys:{'test-key-1':publicKey},repoUrl:suspended.payload.repoUrl}), (e)=>e.code==='LICENSE_STATUS_INVALID');
});

test('repo mismatch and missing entitlement fail closed',()=>{
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
  const license=signedLicense({privateKey});
  assert.throws(()=>verifyLicense(license,{publicKeys:{'test-key-1':publicKey},repoUrl:'https://github.com/example/other-app'}), (e)=>e.code==='LICENSE_REPO_MISMATCH');
  assert.throws(()=>verifyLicense(license,{publicKeys:{'test-key-1':publicKey},repoUrl:license.payload.repoUrl,requiredFeatures:['business-truth']}), (e)=>e.code==='LICENSE_FEATURE_NOT_ENTITLED');
});

test('time bounds are enforced locally with bounded clock skew',()=>{
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
  const notYet=signedLicense({privateKey,overrides:{notBefore:'2026-10-10T00:00:00.000Z',expiresAt:'2026-11-01T00:00:00.000Z'}});
  assert.throws(()=>verifyLicense(notYet,{publicKeys:{'test-key-1':publicKey},repoUrl:notYet.payload.repoUrl,now:new Date('2026-10-09T23:58:00.000Z'),clockSkewSeconds:30}), (e)=>e.code==='LICENSE_NOT_YET_VALID');
  const expired=signedLicense({privateKey,overrides:{expiresAt:'2026-10-01T00:00:10.000Z'}});
  assert.throws(()=>verifyLicense(expired,{publicKeys:{'test-key-1':publicKey},repoUrl:expired.payload.repoUrl,now:new Date('2026-10-01T00:01:00.000Z'),clockSkewSeconds:30}), (e)=>e.code==='LICENSE_EXPIRED');
});

test('license file and public key loading support rotation by kid',async()=>{
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
  const license=signedLicense({privateKey});
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-license-key-'));
  const licenseFile=path.join(dir,'witness-license.json');
  const keyFile=path.join(dir,'public-keys.json');
  await fs.writeFile(licenseFile,JSON.stringify(license,null,2));
  await fs.writeFile(keyFile,JSON.stringify({'test-key-1':publicKey.export({type:'spki',format:'pem'})},null,2));
  const loaded=await readLicenseFile(licenseFile);
  const keys=await loadLicensePublicKeys({filePath:keyFile,kid:loaded.kid});
  assert.equal(assertValidLicense(loaded,{publicKeys:keys,repoUrl:loaded.payload.repoUrl}).valid,true);
  await fs.rm(dir,{recursive:true,force:true});
});

test('repository origin resolution is local-only and normalized',async()=>{
  const repoDir=await gitRepoWithOrigin();
  try {
    assert.equal(await resolveRepositoryUrl(repoDir),'https://github.com/example/acme-app');
  } finally {
    await fs.rm(repoDir,{recursive:true,force:true});
  }
});

test('CLI verifies a valid license and returns dedicated failure code on repo mismatch',async()=>{
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
  const license=signedLicense({privateKey});
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-license-cli-'));
  const licenseFile=path.join(dir,'witness-license.json');
  const publicKeyFile=path.join(dir,'public.pem');
  await fs.writeFile(licenseFile,JSON.stringify(license,null,2));
  await fs.writeFile(publicKeyFile,publicKey.export({type:'spki',format:'pem'}));
  const good=await execFileAsync(process.execPath,['./bin/witness.js','license','verify','--license',licenseFile,'--repo-url','https://github.com/example/acme-app','--public-key',publicKeyFile],{cwd:path.resolve('.')});
  const goodResult=JSON.parse(good.stdout);
  assert.equal(goodResult.valid,true);
  assert.equal(goodResult.plan,'pro');

  await assert.rejects(
    execFileAsync(process.execPath,['./bin/witness.js','license','verify','--license',licenseFile,'--repo-url','https://github.com/example/other-app','--public-key',publicKeyFile],{cwd:path.resolve('.')}),
    (error)=>Number(error?.code)===LICENSE_EXIT_CODE || Number(error?.status)===LICENSE_EXIT_CODE
  );
  await fs.rm(dir,{recursive:true,force:true});
});
