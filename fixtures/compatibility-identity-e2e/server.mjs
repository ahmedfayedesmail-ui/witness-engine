import http from 'node:http';
import {URLSearchParams} from 'node:url';

export async function startIdentityLab({appPort=5210,idpPort=5211}={}){
  const capture={oidc:null,saml:null};
  const app=http.createServer(async(req,res)=>{
    if(req.method==='GET'&&req.url==='/health'){res.writeHead(200);res.end('ok');return;}
    if(req.method==='GET'&&req.url==='/oidc-client'){
      const params=new URLSearchParams({
        client_id:'synthetic-client',
        redirect_uri:'http://127.0.0.1:'+appPort+'/oidc-callback',
        response_type:'code',
        scope:'openid profile',
        state:'SYNTHETIC-OIDC-STATE-001',
        code_challenge:'SYNTHETIC-OIDC-VERIFIER-001',
        code_challenge_method:'plain'
      });
      res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
      res.end('<!doctype html><html><body><h1>OIDC Synthetic Client</h1><a id="start" href="http://127.0.0.1:'+idpPort+'/oidc/authorize?'+params.toString()+'">Sign in with Synthetic IdP</a></body></html>');
      return;
    }
    if(req.method==='GET'&&req.url==='/saml-client'){
      const params=new URLSearchParams({
        acs:'http://127.0.0.1:'+appPort+'/saml/acs',
        relay:'SYNTHETIC-SAML-RELAY-001'
      });
      res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
      res.end('<!doctype html><html><body><h1>SAML Synthetic Service Provider</h1><a id="start" href="http://127.0.0.1:'+idpPort+'/saml/login?'+params.toString()+'">Continue with Synthetic SAML</a></body></html>');
      return;
    }
    if(req.method==='GET'&&req.url?.startsWith('/oidc-callback')){
      const qs=new URL(req.url,'http://127.0.0.1:'+appPort).searchParams;
      const code=qs.get('code');const state=qs.get('state');
      res.writeHead(200,{'content-type':'text/html; charset=utf-8','access-control-allow-origin':'http://127.0.0.1:'+idpPort});
      res.end('<!doctype html><html><body><h1>OIDC Callback</h1><p id="result">processing</p><script>'+
        'const p=new URLSearchParams(location.search);'+
        'fetch("http://127.0.0.1:'+idpPort+'/oidc/token",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({code:p.get("code"),state:p.get("state"),client_id:"synthetic-client",code_verifier:"SYNTHETIC-OIDC-VERIFIER-001"})}).then(r=>r.json()).then(x=>document.getElementById("result").textContent=(x.access_token&&x.id_token)?"OIDC-COMPLETE":"OIDC-FAILED").catch(()=>document.getElementById("result").textContent="OIDC-FAILED");'+
        '</script></body></html>');
      capture.oidc={code,state};
      return;
    }
    if(req.method==='POST'&&req.url==='/saml/acs'){
      let body='';for await(const chunk of req) body+=chunk;
      const p=new URLSearchParams(body);
      const encoded=p.get('SAMLResponse')||'';const relay=p.get('RelayState')||'';
      let assertion='';try{assertion=Buffer.from(encoded,'base64').toString('utf8');}catch{}
      capture.saml={base64:encoded,relay,assertion};
      res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
      res.end('<!doctype html><html><body><h1>SAML ACS</h1><p id="result">'+(relay==='SYNTHETIC-SAML-RELAY-001'&&assertion.includes('SYNTHETIC-SAML-SUBJECT-001')?'SAML-COMPLETE':'SAML-FAILED')+'</p></body></html>');
      return;
    }
    res.writeHead(404);res.end();
  });

  const idp=http.createServer(async(req,res)=>{
    if(req.method==='GET'&&req.url==='/health'){res.writeHead(200);res.end('ok');return;}
    if(req.method==='GET'&&req.url?.startsWith('/oidc/authorize')){
      const u=new URL(req.url,'http://127.0.0.1:'+idpPort);const q=u.searchParams;
      const approval='/oidc/approve?redirect_uri='+encodeURIComponent(q.get('redirect_uri'))+'&state='+encodeURIComponent(q.get('state'))+'&client_id='+encodeURIComponent(q.get('client_id'))+'&code_challenge='+encodeURIComponent(q.get('code_challenge'));
      res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
      res.end('<!doctype html><html><body><h1>Synthetic OIDC Identity Provider</h1><p id="identity">Synthetic Customer</p><a id="approve" href="'+approval+'">Approve synthetic login</a></body></html>');
      return;
    }
    if(req.method==='GET'&&req.url?.startsWith('/oidc/approve')){
      const u=new URL(req.url,'http://127.0.0.1:'+idpPort);const q=u.searchParams;
      const callback=new URL(q.get('redirect_uri'));callback.search=new URLSearchParams({code:'SYNTHETIC-OIDC-CODE-001',state:q.get('state')}).toString();
      res.writeHead(302,{location:callback.href});res.end();return;
    }
    if(req.method==='OPTIONS'&&req.url==='/oidc/token'){
      res.writeHead(204,{'access-control-allow-origin':'http://127.0.0.1:'+appPort,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'content-type'});res.end();return;
    }
    if(req.method==='POST'&&req.url==='/oidc/token'){
      let body='';for await(const chunk of req) body+=chunk;
      let json={};try{json=JSON.parse(body);}catch{}
      const ok=json.code==='SYNTHETIC-OIDC-CODE-001'&&json.state==='SYNTHETIC-OIDC-STATE-001'&&json.code_verifier==='SYNTHETIC-OIDC-VERIFIER-001';
      if(!ok){res.writeHead(400,{'content-type':'application/json','access-control-allow-origin':'http://127.0.0.1:'+appPort});res.end(JSON.stringify({error:'invalid_grant'}));return;}
      const token={access_token:'SYNTHETIC-OIDC-ACCESS-TOKEN-NOT-REAL',id_token:'SYNTHETIC-OIDC-ID-TOKEN-NOT-REAL',refresh_token:'SYNTHETIC-OIDC-REFRESH-TOKEN-NOT-REAL',token_type:'Bearer',expires_in:3600};
      res.writeHead(200,{'content-type':'application/json','access-control-allow-origin':'http://127.0.0.1:'+appPort});res.end(JSON.stringify(token));return;
    }
    if(req.method==='GET'&&req.url?.startsWith('/saml/login')){
      const u=new URL(req.url,'http://127.0.0.1:'+idpPort);const acs=u.searchParams.get('acs');const relay=u.searchParams.get('relay');
      const xml='<saml:Assertion><saml:Subject>SYNTHETIC-SAML-SUBJECT-001</saml:Subject><saml:Attribute Name="email">synthetic.customer@example.test</saml:Attribute><saml:Attribute Name="role">customer</saml:Attribute></saml:Assertion>';
      const encoded=Buffer.from(xml,'utf8').toString('base64');
      res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
      res.end('<!doctype html><html><body><h1>Synthetic SAML Identity Provider</h1><form id="saml" method="POST" action="'+acs+'"><input type="hidden" name="SAMLResponse" value="'+encoded+'"><input type="hidden" name="RelayState" value="'+relay+'"><button type="submit">Continue</button></form></body></html>');
      return;
    }
    res.writeHead(404);res.end();
  });

  await new Promise((resolve,reject)=>app.listen(appPort,'127.0.0.1',resolve).on('error',reject));
  await new Promise((resolve,reject)=>idp.listen(idpPort,'127.0.0.1',resolve).on('error',reject));
  return {app,idp,capture,ports:{appPort,idpPort},close:async()=>{await new Promise(r=>app.close(r));await new Promise(r=>idp.close(r));}};
}

if(import.meta.url===new URL(process.argv[1], 'file://').href){
  const lab=await startIdentityLab();console.log('identity lab ready',lab.ports);process.on('SIGTERM',async()=>{await lab.close();process.exit(0);});
}
