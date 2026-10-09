import http from 'node:http';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';

const role=process.env.ROLE||'web';
const port=Number(process.env.PORT||5200);
const traceFile=process.env.TRACE_FILE||'';
const riskUrl=process.env.RISK_URL||'http://127.0.0.1:5202';
const allowedOrigin='http://127.0.0.1:5200';
const AUTH='Bearer SYNTHETIC-CROSS-ORIGIN-AUTH-NOT-REAL';
const traceId=process.env.TRACE_ID||'trace-cross-origin-001';

function json(res,status,payload,extra={}){
  res.writeHead(status,{'content-type':'application/json',...extra});
  res.end(JSON.stringify(payload));
}
function page(){
  return '<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"><title>Cross-Origin Distributed Fixture</title></head><body><h1>Cross-Origin Distributed Fixture</h1><p id="payment-state">Payment successful</p><p id="api-state">ready</p><p id="service-chain">gateway-ready</p></body></html>';
}

const server=http.createServer(async(req,res)=>{
  if(req.method==='GET'&&req.url==='/health'){json(res,200,{role,status:'ok'});return;}
  if(role==='web'&&req.method==='GET'&&req.url==='/checkout'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(page());return;}
  if(role==='gateway'&&req.method==='OPTIONS'&&req.url==='/state'){
    const origin=req.headers.origin;
    if(origin!==allowedOrigin){res.writeHead(403);res.end();return;}
    res.writeHead(204,{'access-control-allow-origin':allowedOrigin,'access-control-allow-methods':'GET, OPTIONS','access-control-allow-headers':'Authorization, Content-Type','access-control-allow-private-network':'true','access-control-max-age':'0'});
    res.end();return;
  }
  if(role==='gateway'&&req.method==='GET'&&req.url==='/state'){
    if(req.headers.origin!==allowedOrigin){json(res,403,{error:'origin-denied'});return;}
    if(req.headers.authorization!==AUTH){json(res,401,{error:'auth-required'});return;}
    const gatewaySpan={
      spanId:'cross-gateway',
      parentSpanId:null,
      service:'cross-origin-gateway',
      operation:'GET /state',
      status:'OK',
      requestBody:{authorization:AUTH},
      responseBody:{payment_status:'paid',status:'paid'}
    };
    let riskData={decision:'REVIEW_REQUIRED',status:'ok'};
    try{
      const rr=await fetch(riskUrl+'/risk',{headers:{'x-trace-id':traceId,'x-parent-span-id':'cross-gateway'}});
      riskData=await rr.json();
      gatewaySpan.status=rr.ok?'OK':'ERROR';
    }catch(error){gatewaySpan.status='ERROR';riskData={error:String(error.message)};}
    const trace={
      schema:'synthetic-runtime-trace.v1',
      traceId,
      spans:[
        gatewaySpan,
        {
          spanId:'cross-risk',
          parentSpanId:'cross-gateway',
          service:'cross-origin-risk',
          operation:'GET /risk',
          status:'OK',
          requestBody:{traceId},
          responseBody:riskData
        }
      ]
    };
    if(traceFile) await fs.writeFile(traceFile,JSON.stringify(trace,null,2)+'\n');
    json(res,200,{payment_status:'paid',status:'paid',risk:riskData},{'access-control-allow-origin':allowedOrigin,'vary':'Origin'});
    return;
  }
  if(role==='risk'&&req.method==='GET'&&req.url==='/risk'){
    json(res,200,{decision:'REVIEW_REQUIRED',service:'cross-origin-risk',synthetic:true});return;
  }
  res.writeHead(404);res.end();
});
server.listen(port,'127.0.0.1',()=>console.log(role+' listening on '+port));
