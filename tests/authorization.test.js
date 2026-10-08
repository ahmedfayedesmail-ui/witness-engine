import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { generateChallenge, verifyTargetOwnership, issueRemoteAuthorization, validateAuthorization, validateChallenge, isPrivateAddress, createLocalAuthorization } from '../src/authorization.js';
import { assertScanTarget } from '../src/target-guard.js';
import { probeTarget } from '../src/target-probe.js';

test('ownership challenge verifies an exact-origin HTTPS file proof', async()=>{
  const server=http.createServer((req,res)=>{
    if(req.url==='/.well-known/witness-verification.txt' && challenge){res.writeHead(200,{'content-type':'text/plain'});res.end(`witness-site=${challenge.token}\n`);return;}
    res.writeHead(404);res.end();
  });
  let challenge;
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  try{
    const port=server.address().port; const url=`http://127.0.0.1:${port}`;
    challenge=generateChallenge(url,{method:'https-file'});
    const proof=await verifyTargetOwnership(url,{method:'https-file',challenge,allowPrivate:true});
    assert.equal(proof.origin,url); assert.equal(proof.method,'https-file');
    assert.equal(validateChallenge(challenge,{url,token:challenge.token})!==null,true);
  } finally { server.close(); }
});



test('remote authorization issuance performs ownership verification itself', async () => {
  const server=http.createServer((req,res)=>{
    if(req.url==='/.well-known/witness-verification.txt' && challenge){
      res.writeHead(200,{'content-type':'text/plain'});
      res.end('witness-site='+challenge.token+'\\n');
      return;
    }
    res.writeHead(404); res.end();
  });
  let challenge=null;
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  try {
    const url='http://127.0.0.1:'+server.address().port;
    challenge=generateChallenge(url,{method:'https-file'});
    const grant=await issueRemoteAuthorization({
      url,
      method:'https-file',
      challenge,
      token:challenge.token,
      allowPrivate:true,
      ttlHours:1
    });
    assert.equal(grant.schema,'witness-authorization.v1');
    assert.equal(grant.authorizationType,'domain-verified');
    assert.equal(grant.target.origin,url);
    assert.equal(grant.proof.method,'https-file');

    await assert.rejects(
      () => issueRemoteAuthorization({
        url,
        verification:{method:'https-file',origin:url,verifiedAt:new Date().toISOString(),tokenHash:'0'.repeat(64),proof:{type:'https-file',url:url+'/.well-known/witness-verification.txt'}},
        allowPrivate:true
      }),
      /Verification token is required/
    );
  } finally {
    server.close();
  }
});
\ntest('authorization rejects expired or wrong-origin grants',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-auth-test-'));
  const {execFile}=await import('node:child_process');
  const {promisify}=await import('node:util');
  await promisify(execFile)('git',['init','-q'],{cwd:dir});
  const grant=await createLocalAuthorization({url:'http://127.0.0.1:8787',repo:dir,ttlHours:1});
  assert.equal(validateAuthorization(grant,{url:'http://127.0.0.1:8787'}),true);
  assert.throws(()=>validateAuthorization(grant,{url:'http://127.0.0.1:9999'}));
  const expired={...grant,expiresAt:new Date(Date.now()-60_000).toISOString()};
  assert.throws(()=>validateAuthorization(expired,{url:'http://127.0.0.1:8787'}));
});

test('restricted network addresses are denied by default',()=>{
  assert.equal(isPrivateAddress('127.0.0.1'),'loopback');
  assert.equal(isPrivateAddress('10.0.0.9'),'private');
  assert.equal(isPrivateAddress('192.168.1.5'),'private');
  assert.equal(isPrivateAddress('8.8.8.8'),null);
});

test('deep scans require authorization and public access is probe-only',async()=>{
  await assert.rejects(()=>assertScanTarget({url:'http://127.0.0.1:40123',mode:'full',allowPrivate:true}));
  await assert.rejects(()=>assertScanTarget({url:'http://127.0.0.1:40123',mode:'public-discovery',discoveryOnly:true,allowPrivate:true}));
});

test('target probe is minimal and read-only',async()=>{
  const server=http.createServer((req,res)=>{res.writeHead(200,{'content-type':'text/html'});res.end('<title>Probe Fixture</title><p>ok</p>');});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  try{const result=await probeTarget(`http://127.0.0.1:${server.address().port}`,{allowPrivate:true});assert.equal(result.status,200);assert.equal(result.title,'Probe Fixture');}finally{server.close();}
});

test('local authorization requires a real git repository',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-auth-'));
  const {execFile}=await import('node:child_process');
  const {promisify}=await import('node:util');
  await promisify(execFile)('git',['init','-q'],{cwd:dir});
  await fs.writeFile(path.join(dir,'README.md'),'demo');
  const grant=await createLocalAuthorization({url:'http://127.0.0.1:8787',repo:dir,ttlHours:1});
  assert.equal(grant.authorizationType,'local-repository');
  assert.equal(grant.target.origin,'http://127.0.0.1:8787');
  assert.ok(grant.signing?.signature);
});

test('authorization grants are tamper-evident',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-auth-signed-'));
  const {execFile}=await import('node:child_process');
  const {promisify}=await import('node:util');
  await promisify(execFile)('git',['init','-q'],{cwd:dir});
  const grant=await createLocalAuthorization({url:'http://127.0.0.1:8787',repo:dir});
  assert.equal(validateAuthorization(grant,{url:'http://127.0.0.1:8787'}),true);
  const forged={...grant,scopes:['read','safe-exploration','destructive']};
  assert.throws(()=>validateAuthorization(forged,{url:'http://127.0.0.1:8787'}));
});
