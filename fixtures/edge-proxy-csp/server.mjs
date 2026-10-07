import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const PORT=Number(process.env.PORT ?? 0);
let backendPort=Number(process.env.BACKEND_PORT ?? 0);
const root=path.resolve(process.cwd(),'fixtures/edge-proxy-csp/public');

const backend=http.createServer((req,res)=>{
  if(req.url==='/api/state'){
    res.writeHead(200,{'content-type':'application/json'});
    return res.end(JSON.stringify({status:'ok'}));
  }
  res.writeHead(404);res.end();
});

backend.listen(backendPort,'127.0.0.1',()=> {
  backendPort = backend.address().port;
  edge.listen(PORT,'127.0.0.1',()=>console.log('EDGE_READY '+edge.address().port));
});

const edge=http.createServer((req,res)=>{
  const common={
    'x-content-type-options':'nosniff',
    'content-security-policy':"default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
  };
  if(req.url==='/health'){res.writeHead(200,{'content-type':'text/plain',...common});return res.end('ok');}
  if(req.url==='/api/state'){
    const p=http.request({hostname:'127.0.0.1',port:backendPort,path:req.url,method:'GET'},r=>{
      let body='';r.on('data',d=>body+=d);r.on('end',()=>{res.writeHead(r.statusCode||502,{'content-type':'application/json',...common});res.end(body);});
    });
    p.on('error',()=>{res.writeHead(502,common);res.end();});p.end();return;
  }
  const relative=req.url==='/dashboard'?'index.html':(req.url==='/'?'index.html':req.url.replace(/^\//,''));
  const file=path.resolve(root,relative);
  const allowed=[path.resolve(root,'index.html'),path.resolve(root,'app.js')];
  if(!allowed.includes(file))return res.writeHead(403).end();
  if(!fs.existsSync(file))return res.writeHead(404).end();
  const type=file.endsWith('.js')?'text/javascript':'text/html';
  res.writeHead(200,{'content-type':type,...common});fs.createReadStream(file).pipe(res);
});
const stop=()=>{edge.close();backend.close();};
process.on('SIGTERM',stop);process.on('SIGINT',stop);
