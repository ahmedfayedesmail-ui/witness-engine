import http from 'node:http';

const port=Number(process.env.PORT||5196);

const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>WebRTC Compatibility Fixture</title></head><body>
<h1>WebRTC Compatibility Fixture</h1><p id="status">starting</p><p id="message"></p>
<script>
(async()=>{
  const status=document.getElementById('status');
  const message=document.getElementById('message');
  try{
    const a=new RTCPeerConnection({iceServers:[]});
    const b=new RTCPeerConnection({iceServers:[]});
    const waitIce=pc=>pc.iceGatheringState==='complete'?Promise.resolve():new Promise(resolve=>{
      pc.addEventListener('icegatheringstatechange',()=>{if(pc.iceGatheringState==='complete')resolve();});
    });
    b.ondatachannel=e=>{e.channel.onmessage=ev=>{message.textContent=String(ev.data);}};
    const dc=a.createDataChannel('witness-cert');
    const opened=new Promise((resolve,reject)=>{
      const t=setTimeout(()=>reject(new Error('datachannel-timeout')),10000);
      dc.onopen=()=>{clearTimeout(t);resolve();};
    });
    const offer=await a.createOffer();
    await a.setLocalDescription(offer);
    await waitIce(a);
    await b.setRemoteDescription(a.localDescription);
    const answer=await b.createAnswer();
    await b.setLocalDescription(answer);
    await waitIce(b);
    await a.setRemoteDescription(b.localDescription);
    await opened;
    dc.send('WEBRTC-COMPLETE');
    await new Promise((resolve,reject)=>{
      const started=Date.now();
      const tick=()=>message.textContent==='WEBRTC-COMPLETE'?resolve():Date.now()-started>5000?reject(new Error('message-timeout')):setTimeout(tick,50);
      tick();
    });
    status.textContent='webrtc-ready';
    window.__witnessWebRtc={connected:true,dataChannelOpen:dc.readyState==='open',iceConnectionState:a.iceConnectionState};
    a.close(); b.close();
  }catch(error){
    status.textContent='webrtc-error';
    window.__witnessWebRtc={connected:false,error:String(error)};
  }
})();
</script></body></html>`;

http.createServer((req,res)=>{
  if(req.method==='GET'&&req.url==='/'){
    res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
    res.end(html); return;
  }
  res.writeHead(404); res.end();
}).listen(port,'127.0.0.1',()=>console.log('webrtc fixture '+port+' ready'));
