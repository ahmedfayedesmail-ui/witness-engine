import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { generateChallenge, verifyTargetOwnership, issueRemoteAuthorization, createLocalAuthorization } from '../src/authorization.js';
import { scanApplication } from '../src/scanner.js';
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
try {
  const out=await scanApplication({url,repo:root,authorization:grant,allowPrivate:true,output:path.join(root,'run'),personas:['guest'],allowSafeActions:false});
  console.log(JSON.stringify({authorization:out.authorization,mode:out.mode,blocked:out.summary.blocked,pages:out.summary.pagesVisited,routes:out.summary.routesDiscovered},null,2));
} finally {server.close();}
