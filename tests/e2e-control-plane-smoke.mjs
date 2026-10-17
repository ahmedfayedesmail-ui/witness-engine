import http from 'node:http';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { generateChallenge, verifyTargetOwnership, issueRemoteAuthorization, createLocalAuthorization } from '../src/authorization.js';
import { scanApplication } from '../src/scanner.js';
import { verifyEvidenceBundle } from '../src/evidence.js';
import crypto from 'node:crypto';
import { createLicenseSigningBytes } from '../src/license.js';
import { PLAN_FEATURES } from '../src/entitlements.js';
const run=promisify(execFile);
const root=await fs.mkdtemp(path.join(os.tmpdir(),'witness-e2e-'));
await run('git',['init','-q'],{cwd:root});
let challenge;
const server=http.createServer((req,res)=>{
  if(req.url==='/robots.txt'){res.writeHead(200,{'content-type':'text/plain'});res.end('Sitemap: http://127.0.0.1:'+server.address().port+'/sitemap.xml');return;}
  if(req.url==='/sitemap.xml'){res.writeHead(200,{'content-type':'application/xml'});res.end('<urlset><url><loc>http://127.0.0.1:'+server.address().port+'/</loc></url></urlset>');return;}
  if(req.url==='/.well-known/witness-verification.txt'&&challenge){res.writeHead(200,{'content-type':'text/plain'});res.end('witness-site='+challenge.token+'\n');return;}
  res.writeHead(200,{'content-type':'text/html'});res.end('<title>WITNESS Fixture</title><a href="/about">About</a>');
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
const url=`http://127.0.0.1:${server.address().port}`;
challenge=generateChallenge(url,{method:'https-file'});
const proof=await verifyTargetOwnership(url,{method:'https-file',challenge,allowPrivate:true});
const grant=await issueRemoteAuthorization({url,verification:proof,ttlHours:1});
const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
const license={schema:'witness-license.v1',kid:'e2e-ephemeral',payload:{licenseId:'lic_e2e_ephemeral',customerId:'customer_e2e',plan:'enterprise-shield',repoUrl:'https://github.com/example/witness-e2e-fixture',issuedAt:new Date(Date.now()-60_000).toISOString(),notBefore:new Date(Date.now()-60_000).toISOString(),expiresAt:new Date(Date.now()+86_400_000).toISOString(),features:[...PLAN_FEATURES['enterprise-shield']],status:'active'},signature:''};
license.signature=crypto.sign(null,createLicenseSigningBytes(license),privateKey).toString('base64url');
const licenseDir=path.join(root,'license');
await fs.mkdir(licenseDir,{recursive:true});
await fs.writeFile(path.join(licenseDir,'license.json'),JSON.stringify(license,null,2),{mode:0o600});
await fs.writeFile(path.join(licenseDir,'public.pem'),publicKey.export({type:'spki',format:'pem'}),{mode:0o600});
try {
  const out=await scanApplication({url,repo:root,authorization:grant,allowPrivate:true,output:path.join(root,'run'),personas:['guest'],allowSafeActions:false,licenseFile:path.join(licenseDir,'license.json'),licensePublicKeyFile:path.join(licenseDir,'public.pem'),licenseRepoUrl:'https://github.com/example/witness-e2e-fixture'});
  const runDir=path.join(root,'run');
  const resultBytes=await fs.readFile(path.join(runDir,'result.json'));
  const manifest=JSON.parse(await fs.readFile(path.join(runDir,'manifest.json'),'utf8'));
  const verification=await verifyEvidenceBundle(runDir,{requireResultDigest:true});
  assert.equal(manifest.resultSha256,crypto.createHash('sha256').update(resultBytes).digest('hex'));
  assert.equal(verification.valid,true);
  assert.equal(verification.resultDigestValid,true);
  console.log(JSON.stringify({authorization:out.authorization,mode:out.mode,blocked:out.summary.blocked,pages:out.summary.pagesVisited,routes:out.summary.routesDiscovered},null,2));
} finally {
  await new Promise(resolve=>server.close(resolve));
  await fs.rm(root,{recursive:true,force:true});
}
