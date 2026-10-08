import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createLocalAuthorization} from '../src/authorization.js';
import {createLicenseSigningBytes} from '../src/license.js';
import {PLAN_FEATURES} from '../src/entitlements.js';
import {scanApi,buildApiPlan,API_SCAN_SCHEMA} from '../src/api-scan.js';

async function tempDir(){return fs.mkdtemp(path.join(os.tmpdir(),'witness-api-scan-'));}

test('API plan executes safe methods and blocks mutations',()=>{
  const plan=buildApiPlan({openapi:'3.1.0',servers:[{url:'/v1'}],paths:{
    '/health':{get:{responses:{'200':{description:'ok'}}}},
    '/transfer':{post:{responses:{'201':{description:'created'}}}}
  }},{baseUrl:'http://127.0.0.1:4999'});
  assert.equal(plan.operations.length,1);
  assert.equal(plan.operations[0].method,'GET');
  assert.equal(plan.blocked.length,1);
  assert.equal(plan.blocked[0].reason,'unsafe-method-not-executed');
});

test('API scan proves OpenAPI contract execution and sensitive evidence minimization',async()=>{
  const dir=await tempDir();
  const repo=path.join(dir,'repo');
  await fs.mkdir(repo,{recursive:true});
  const {execFileSync}=await import('node:child_process');
  execFileSync('git',['-C',repo,'init','-q']);
  execFileSync('git',['-C',repo,'remote','add','origin','https://github.com/atlas-labs/api-cert']);
  const server=http.createServer((req,res)=>{
    if(req.url==='/health'){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({status:'ok'}));return;}
    if(req.url==='/sensitive'){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({status:'ok',access_token:'SYNTHETIC-API-TOKEN',password:'SYNTHETIC-PASSWORD',account_number:'SYNTHETIC-ACCOUNT-0001'}));return;}
    if(req.url==='/unsafe'){res.writeHead(200);res.end('should never execute');return;}
    res.writeHead(404);res.end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=server.address().port;
  const baseUrl='http://127.0.0.1:'+port;
  const openApi=path.join(dir,'openapi.json');
  await fs.writeFile(openApi,JSON.stringify({openapi:'3.1.0',paths:{
    '/health':{get:{responses:{'200':{description:'ok'}}}},
    '/sensitive':{get:{responses:{'200':{description:'ok'}}}},
    '/unsafe':{post:{responses:{'204':{description:'blocked'}}}}
  }}));
  const grant=path.join(dir,'grant.json');
  const g=await createLocalAuthorization({url:baseUrl,repo});
  await fs.writeFile(grant,JSON.stringify(g));
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
  const now=new Date();
  const payload={licenseId:'lic_api_test',customerId:'customer_api_test',plan:'pro',repoUrl:'https://github.com/atlas-labs/api-cert',issuedAt:now.toISOString(),notBefore:now.toISOString(),expiresAt:new Date(Date.now()+3600000).toISOString(),features:[...PLAN_FEATURES['pro']],status:'active'};
  const envelope={schema:'witness-license.v1',kid:'api-test',payload,signature:''};
  envelope.signature=crypto.sign(null,createLicenseSigningBytes(envelope),privateKey).toString('base64url');
  const lic=path.join(dir,'license.json'),pub=path.join(dir,'public.pem');
  await fs.writeFile(lic,JSON.stringify(envelope,null,2));
  await fs.writeFile(pub,publicKey.export({type:'spki',format:'pem'}));
  const out=path.join(dir,'out');
  const result=await scanApi({baseUrl,openApiFile:openApi,grantFile:grant,licenseFile:lic,licensePublicKeyFile:pub,repoPath:repo,output:out});
  server.close();
  assert.equal(result.schema,API_SCAN_SCHEMA);
  assert.equal(result.summary.operationsExecuted,2);
  assert.equal(result.summary.blockedOperations,1);
  assert.equal(result.summary.confirmedFindings,0);
  const evidence=await fs.readFile(path.join(out,'evidence.jsonl'),'utf8');
  assert.equal(evidence.includes('SYNTHETIC-API-TOKEN'),false);
  assert.equal(evidence.includes('SYNTHETIC-PASSWORD'),false);
  assert.equal(evidence.includes('SYNTHETIC-ACCOUNT-0001'),false);
});


test('API scan reports an exact OpenAPI response-status violation', async()=>{
  const dir=await tempDir();
  const repo=path.join(dir,'repo');
  await fs.mkdir(repo,{recursive:true});
  const {execFileSync}=await import('node:child_process');
  execFileSync('git',['-C',repo,'init','-q']);
  execFileSync('git',['-C',repo,'remote','add','origin','https://github.com/atlas-labs/api-status-cert']);
  const server=http.createServer((req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({ok:true}));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const baseUrl='http://127.0.0.1:'+server.address().port;
  const openApi=path.join(dir,'openapi.json');
  await fs.writeFile(openApi,JSON.stringify({openapi:'3.1.0',paths:{'/health':{get:{responses:{'201':{description:'created'}}}}}}));
  const grant=path.join(dir,'grant.json');
  await fs.writeFile(grant,JSON.stringify(await createLocalAuthorization({url:baseUrl,repo})));
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
  const now=new Date();
  const payload={licenseId:'lic_api_status_test',customerId:'customer_api_status_test',plan:'pro',repoUrl:'https://github.com/atlas-labs/api-status-cert',issuedAt:now.toISOString(),notBefore:now.toISOString(),expiresAt:new Date(Date.now()+3600000).toISOString(),features:[...PLAN_FEATURES['pro']],status:'active'};
  const envelope={schema:'witness-license.v1',kid:'api-status-test',payload,signature:''};
  envelope.signature=crypto.sign(null,createLicenseSigningBytes(envelope),privateKey).toString('base64url');
  const lic=path.join(dir,'license.json'),pub=path.join(dir,'public.pem');
  await fs.writeFile(lic,JSON.stringify(envelope,null,2));
  await fs.writeFile(pub,publicKey.export({type:'spki',format:'pem'}));
  const result=await scanApi({baseUrl,openApiFile:openApi,grantFile:grant,licenseFile:lic,licensePublicKeyFile:pub,repoPath:repo,output:path.join(dir,'out')});
  server.close();
  assert.equal(result.summary.confirmedFindings,1);
  assert.equal(result.findings[0].code,'API-002');
  assert.equal(result.findings[0].actualStatus,200);
  assert.deepEqual(result.findings[0].expectedStatuses,[201]);
});


test('API plan blocks OpenAPI servers that escape the authorized origin unless allowlisted', () => {
  const blocked = buildApiPlan({
    openapi:'3.1.0',
    servers:[{url:'https://internal.example/'}],
    paths:{'/health':{get:{responses:{'200':{description:'ok'}}}}}
  }, {baseUrl:'https://public.example/'});
  assert.equal(blocked.operations.length,0);
  assert.equal(blocked.blocked.length,1);
  assert.equal(blocked.blocked[0].reason,'cross-origin-server-not-allowlisted');
  assert.equal(blocked.blocked[0].serverOrigin,'https://internal.example');

  const allowed = buildApiPlan({
    openapi:'3.1.0',
    servers:[{url:'https://api.example/'}],
    paths:{'/health':{get:{responses:{'200':{description:'ok'}}}}}
  }, {baseUrl:'https://public.example/',allowedOrigins:['https://api.example']});
  assert.equal(allowed.operations.length,1);
  assert.equal(allowed.operations[0].url,'https://api.example/health');
});

test('API plan keeps relative OpenAPI servers on the authorized origin', () => {
  const plan = buildApiPlan({
    openapi:'3.1.0',
    servers:[{url:'/v2'}],
    paths:{'/health':{get:{responses:{'200':{description:'ok'}}}}}
  }, {baseUrl:'https://public.example'});
  assert.equal(plan.operations[0].url,'https://public.example/v2/health');
});


test('API plan blocks malformed OpenAPI server URLs instead of silently falling back', () => {
  const plan = buildApiPlan({
    openapi:'3.1.0',
    servers:[{url:'://not-a-url'}],
    paths:{'/health':{get:{responses:{'200':{description:'ok'}}}}}
  }, {baseUrl:'https://public.example'});
  assert.equal(plan.operations.length,0);
  assert.equal(plan.blocked[0].reason,'invalid-openapi-server-url');
});
