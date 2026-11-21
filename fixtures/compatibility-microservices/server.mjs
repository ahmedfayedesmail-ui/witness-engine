import http from 'node:http';
import fs from 'node:fs/promises';

const port = Number(process.env.PORT || 5190);
const traceOutput = process.env.TRACE_OUTPUT;
const service = process.env.SERVICE || 'gateway';
const upstream = process.env.UPSTREAM || null;
const ledger = process.env.LEDGER || null;
const secretMarker = 'SYNTHETIC-DISTRIBUTED-SECRET-NOT-REAL';
const traceId = process.env.TRACE_ID || 'trace-microservices-cert-001';
const spans = [];

function readBody(req){
  return new Promise((resolve,reject)=>{
    let body=''; req.on('data',chunk=>body+=chunk);
    req.on('end',()=>resolve(body)); req.on('error',reject);
  });
}
async function callService(url,path,payload,parentSpanId,childService,operation){
  const requestBody=JSON.stringify(payload);
  const response=await fetch(url+path,{
    method:'POST',
    headers:{
      'content-type':'application/json',
      'x-trace-id':traceId,
      'x-parent-span-id':parentSpanId,
      'x-span-id':childService
    },
    body:requestBody
  });
  const text=await response.text();
  let data; try{data=JSON.parse(text);}catch{data={text};}
  return {response,data,span:{
    spanId:childService,
    parentSpanId,
    service:childService,
    operation,
    status:response.ok?'OK':'ERROR',
    requestBody:payload,
    responseBody:data
  }};
}
const server=http.createServer(async(req,res)=>{
  if(req.method==='GET'&&req.url==='/health'){
    res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({service,status:'ok'}));return;
  }
  if(service==='gateway'&&req.method==='POST'&&req.url==='/transfer'){
    spans.length=0;
    try{
      const gatewayInput={amount:12500,account:'SYNTHETIC-ACCOUNT-0001',secret:secretMarker};
      const risk=await callService(upstream,'/risk',{account:'SYNTHETIC-ACCOUNT-0001',secret:secretMarker},'gateway','risk-service','POST /risk');
      spans.push(risk.span);
      if(!risk.response.ok) throw new Error('risk failed');
      const reserve=await callService(ledger,'/reserve',{amount:12500,account:'SYNTHETIC-ACCOUNT-0001',secret:secretMarker},'risk-service','ledger-service','POST /reserve');
      spans.push(reserve.span);
      if(!reserve.response.ok) throw new Error('ledger failed');
      spans.unshift({
        spanId:'gateway',
        parentSpanId:null,
        service:'gateway',
        operation:'POST /transfer',
        status:'OK',
        requestBody:gatewayInput,
        responseBody:{status:'APPROVED',secret:secretMarker}
      });
      await fs.writeFile(traceOutput,JSON.stringify({schema:'synthetic-runtime-trace.v1',traceId,spans},null,2)+'\n');
      res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({status:'APPROVED'}));
    }catch(error){
      spans.unshift({spanId:'gateway',parentSpanId:null,service:'gateway',operation:'POST /transfer',status:'ERROR',requestBody:{secret:secretMarker},responseBody:{error:String(error.message)}});
      await fs.writeFile(traceOutput,JSON.stringify({schema:'synthetic-runtime-trace.v1',traceId,spans},null,2)+'\n');
      res.writeHead(502,{'content-type':'application/json'});res.end(JSON.stringify({status:'ERROR'}));
    }
    return;
  }
  if((service==='risk-service'&&req.method==='POST'&&req.url==='/risk')||(service==='ledger-service'&&req.method==='POST'&&req.url==='/reserve')){
    await readBody(req);
    const body=service==='risk-service'
      ? {decision:'REVIEW_REQUIRED',service:'risk-service',secret:secretMarker}
      : {reserved:true,service:'ledger-service',secret:secretMarker};
    res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(body));return;
  }
  res.writeHead(404);res.end();
});
server.listen(port,'127.0.0.1',()=>console.log(service+' listening on http://127.0.0.1:'+port));
