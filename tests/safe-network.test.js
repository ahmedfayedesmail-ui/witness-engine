import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { safeFetch } from '../src/safe-network.js';

function classify(address){
  if(address==='127.0.0.1') return 'loopback';
  if(address.startsWith('10.')) return 'private';
  return null;
}

test('connection-time DNS policy blocks a public hostname when resolver returns loopback', async () => {
  let hits=0;
  const server=http.createServer((req,res)=>{
    hits += 1;
    res.writeHead(200,{'content-type':'text/plain'});
    res.end('unexpected');
  });
  await new Promise((resolve,reject)=>server.listen(0,'127.0.0.1',resolve).once('error',reject));
  const port=server.address().port;

  try{
    await assert.rejects(
      safeFetch('http://public.example.test:'+port+'/',{
        classifyAddress:classify,
        lookup:async()=>[{address:'127.0.0.1',family:4}]
      }),
      /SAFE_NETWORK_CONNECTION_BLOCKED/
    );
    assert.equal(hits,0);
  }finally{
    await new Promise(resolve=>server.close(()=>resolve()));
  }
});

test('connection-time DNS policy permits explicitly authorized private targets and preserves Host', async () => {
  let seenHost=null;
  const server=http.createServer((req,res)=>{
    seenHost=req.headers.host;
    res.writeHead(200,{'content-type':'text/plain'});
    res.end('ok');
  });
  await new Promise((resolve,reject)=>server.listen(0,'127.0.0.1',resolve).once('error',reject));
  const port=server.address().port;

  try{
    const response=await safeFetch('http://public.example.test:'+port+'/health',{
      allowPrivate:true,
      classifyAddress:classify,
      lookup:async()=>[{address:'127.0.0.1',family:4}]
    });
    assert.equal(response.status,200);
    assert.equal(await response.text(),'ok');
    assert.equal(seenHost,'public.example.test:'+port);
  }finally{
    await new Promise(resolve=>server.close(()=>resolve()));
  }
});

test('connection-time DNS policy rejects an unexpected DNS error instead of falling back', async () => {
  await assert.rejects(
    safeFetch('http://public.example.test/',{
      classifyAddress:classify,
      lookup:async()=>{ throw new Error('simulated resolver outage'); }
    }),
    /SAFE_NETWORK_CONNECTION_DNS_FAILED/
  );
});
