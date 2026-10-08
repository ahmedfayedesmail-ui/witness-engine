import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {resolveSafeConnectionAddress,safeRequest} from '../src/safe-network.js';

test('safe connection resolver rejects a DNS answer that is restricted by policy', async () => {
  await assert.rejects(
    () => resolveSafeConnectionAddress('https://example.test/', {
      lookup: async () => [{address:'127.0.0.1',family:4}]
    }),
    /restricted network addresses/
  );
});

test('safe requests pin the validated address for the actual socket connection', async () => {
  const server=http.createServer((req,res)=>{res.writeHead(200,{'content-type':'text/plain'});res.end('pinned');});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  let lookups=0;
  try {
    const port=server.address().port;
    const result=await safeRequest('http://example.test:'+port+'/',{
      lookupResolver:async(hostname)=>{lookups+=1;assert.equal(hostname,'example.test');return [{address:'127.0.0.1',family:4}];},
      allowPrivate:true,
      timeoutMs:3000
    });
    assert.equal(result.status,200);
    assert.equal(result.body,'pinned');
    assert.equal(result.address,'127.0.0.1');
    assert.equal(lookups,1);
  } finally {
    server.close();
  }
});

test('safe requests reject oversized response bodies instead of retaining unbounded payloads', async () => {
  const server=http.createServer((req,res)=>{res.writeHead(200);res.end('0123456789abcdef');});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  try {
    const port=server.address().port;
    await assert.rejects(
      () => safeRequest('http://127.0.0.1:'+port+'/',{allowPrivate:true,maxResponseBytes:8,timeoutMs:3000}),
      /exceeded the configured size limit/
    );
  } finally {
    server.close();
  }
});
