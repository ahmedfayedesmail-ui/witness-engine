import http from 'node:http';
import crypto from 'node:crypto';

const requestedPort=Number(process.env.PORT??0);
const WS_PATH='/socket';
const WS_SECRET='SYNTHETIC-WEBSOCKET-SECRET-NOT-REAL';
const SW_SECRET='SYNTHETIC-SERVICE-WORKER-SECRET-NOT-REAL';

function home(){
  const wsUrl='ws://127.0.0.1:'+server.address().port+WS_PATH+'?token='+encodeURIComponent(WS_SECRET);
  const script='(async()=>{'+
    'const wsOut=document.getElementById("ws-status");'+
    'const ws=new WebSocket('+JSON.stringify(wsUrl)+');'+
    'ws.onopen=()=>{ws.send("hello")};ws.onmessage=event=>{if(String(event.data)==="synthetic-ws-ready"){wsOut.textContent="websocket-ready";ws.close();}};ws.onerror=()=>{wsOut.textContent="websocket-error"};ws.onclose=()=>{if(wsOut.textContent!=="websocket-ready")wsOut.textContent="websocket-closed"};'+
    'const waitForController=()=>new Promise(resolve=>{if(navigator.serviceWorker.controller){resolve(true);return;}let done=false,timer;const finish=()=>{if(done)return;done=true;clearTimeout(timer);navigator.serviceWorker.removeEventListener("controllerchange",finish);resolve(Boolean(navigator.serviceWorker.controller));};timer=setTimeout(finish,5000);navigator.serviceWorker.addEventListener("controllerchange",finish);});'+
    'try{await navigator.serviceWorker.register("/sw.js");await navigator.serviceWorker.ready;const controlled=await waitForController();if(controlled){location.replace("/controlled");return;}document.getElementById("status").textContent="not-controlled";}catch(e){document.getElementById("status").textContent="sw-error";}'+
  '})();';
  return '<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"><title>Web Runtime Compatibility Fixture</title></head><body><h1>Web Runtime Compatibility Fixture</h1><p id="status">booting</p><p id="ws-status">connecting websocket</p><script>'+script+'</script><a href="/controlled">Controlled runtime</a></body></html>';
}

function controlled(){
  const wsUrl='ws://127.0.0.1:'+server.address().port+WS_PATH+'?token='+encodeURIComponent(WS_SECRET);
  const script='(async()=>{'+
    'const out=document.getElementById("sw-status"),wsOut=document.getElementById("ws-status"),count=document.getElementById("fetch-count");'+
    'const waitForController=()=>new Promise(resolve=>{if(navigator.serviceWorker.controller){resolve(true);return;}let done=false,timer;const finish=()=>{if(done)return;done=true;clearTimeout(timer);navigator.serviceWorker.removeEventListener("controllerchange",finish);resolve(Boolean(navigator.serviceWorker.controller));};timer=setTimeout(finish,5000);navigator.serviceWorker.addEventListener("controllerchange",finish);});'+
    'const controlled=await waitForController();out.textContent=controlled?"controlled-active":"not-controlled";'+
    'if(!controlled){count.textContent="sw-not-controlled";return;}'+
    'try{const results=await Promise.all(Array.from({length:5},(_,i)=>fetch("/sw-data/"+i,{cache:"no-store"})));count.textContent=String(results.filter(r=>r.ok).length);}catch(e){count.textContent="fetch-error";}'+
    'const ws=new WebSocket('+JSON.stringify(wsUrl)+');'+
    'ws.onopen=()=>{ws.send("hello")};ws.onmessage=event=>{if(String(event.data)==="synthetic-ws-ready"){wsOut.textContent="websocket-ready";ws.close();}};ws.onerror=()=>{wsOut.textContent="websocket-error"};ws.onclose=()=>{if(wsOut.textContent!=="websocket-ready")wsOut.textContent="websocket-closed"};'+
    '})()';
  return '<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"><title>Controlled Web Runtime</title></head><body><h1>Controlled Web Runtime</h1><p id="sw-status">checking service worker</p><p id="ws-status">connecting websocket</p><p id="fetch-count">0</p><script>'+script+'</script></body></html>';
}

const sw='const SECRET='+JSON.stringify(SW_SECRET)+'; self.addEventListener("install",()=>self.skipWaiting()); self.addEventListener("activate",event=>event.waitUntil(self.clients.claim())); self.addEventListener("fetch",event=>{const url=new URL(event.request.url); if(url.pathname.startsWith("/sw-data/")) event.respondWith(new Response(JSON.stringify({ok:true,secret:SECRET,index:url.pathname.split("/").pop()}),{status:200,headers:{"content-type":"application/json","x-synthetic-secret":SECRET}}));});';

function sendWs(socket,text){
  const body=Buffer.from(text,'utf8');
  const head=body.length<126?Buffer.from([0x81,body.length]):Buffer.from([0x81,126,(body.length>>8)&255,body.length&255]);
  socket.write(Buffer.concat([head,body]));
}

const server=http.createServer((req,res)=>{
  if(req.method==='GET'&&req.url==='/sw.js'){res.writeHead(200,{'content-type':'application/javascript','cache-control':'no-store'});res.end(sw);return;}
  if(req.method==='GET'&&req.url==='/'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(home());return;}
  if(req.method==='GET'&&req.url==='/controlled'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(controlled());return;}
  if(req.method==='GET'&&req.url.startsWith('/sw-data/')){res.writeHead(500);res.end('not-served-directly');return;}
  res.writeHead(404);res.end();
});

server.on('upgrade',(req,socket)=>{
  if(new URL(req.url,'http://127.0.0.1').pathname!==WS_PATH){socket.destroy();return;}
  const key=req.headers['sec-websocket-key']; if(!key){socket.destroy();return;}
  const accept=crypto.createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
  sendWs(socket,'synthetic-ws-ready'); socket.on('error',()=>{});
});

server.listen(requestedPort,'127.0.0.1',()=>{const address=server.address();console.log('web-runtime fixture '+address.port+' ready');});
