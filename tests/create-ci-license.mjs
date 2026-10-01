import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PLAN_FEATURES } from '../src/entitlements.js';
import { createLicenseSigningBytes, resolveRepositoryUrl } from '../src/license.js';

const outputDir = path.resolve(process.argv[2] || '/tmp/witness-license');
await fs.mkdir(outputDir,{recursive:true});

const repoUrl = await resolveRepositoryUrl(process.cwd());
const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
const now = new Date();
const payload = {
  licenseId:'lic_ci_ephemeral',
  customerId:'customer_ci',
  plan:'enterprise-shield',
  repoUrl,
  issuedAt:new Date(now.getTime()-60_000).toISOString(),
  notBefore:new Date(now.getTime()-60_000).toISOString(),
  expiresAt:new Date(now.getTime()+86_400_000).toISOString(),
  features:[...PLAN_FEATURES['enterprise-shield']],
  status:'active'
};
const envelope={schema:'witness-license.v1',kid:'ci-ephemeral',payload,signature:''};
envelope.signature=crypto.sign(null,createLicenseSigningBytes(envelope),privateKey).toString('base64url');

await fs.writeFile(path.join(outputDir,'license.json'),JSON.stringify(envelope,null,2),{mode:0o600});
await fs.writeFile(path.join(outputDir,'public.pem'),publicKey.export({type:'spki',format:'pem'}),{mode:0o600});
console.log(JSON.stringify({
  licenseFile:path.join(outputDir,'license.json'),
  publicKeyFile:path.join(outputDir,'public.pem'),
  repoUrl
},null,2));
