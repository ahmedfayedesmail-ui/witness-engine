import http from 'node:http';
const port=Number(process.env.PORT||9555);
const fixed=process.env.FIXED==='1';
let state={payment_status:fixed?'paid':'unpaid',status:fixed?'paid':'pending',order_id:'42'};
const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>WITNESS Business Truth Fixture</title></head><body>
<h1>Business Truth demo</h1><button id="pay">Continue</button><p id="status">Ready</p>
<script>document.querySelector('#pay').addEventListener('click',async()=>{const s=document.querySelector('#status');try{await fetch('/api/pay',{method:'POST'});}catch{}s.textContent='Payment successful';});</script></body></html>`;
const server=http.createServer((req,res)=>{
  if(req.url==='/api/order/42'&&req.method==='GET'){res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(state));return;}
  if(req.url==='/api/pay'&&req.method==='POST'){if(fixed) state={payment_status:'paid',status:'paid',order_id:'42'};res.writeHead(fixed?200:500,{'content-type':'application/json'});res.end(JSON.stringify({ok:fixed}));return;}
  res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(html);
}).listen(port,'127.0.0.1',()=>console.log(`Business Truth fixture listening on http://127.0.0.1:${port} fixed=${fixed}`));
