import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns/promises';
import net from 'node:net';

function parseTarget(url){
  const target=new URL(String(url||''));
  if(!['http:','https:'].includes(target.protocol)){
    throw new Error('SAFE_NETWORK_URL_INVALID: target must use HTTP or HTTPS.');
  }
  if(target.username || target.password){
    throw new Error('SAFE_NETWORK_URL_CREDENTIALS_FORBIDDEN: target URL must not contain userinfo.');
  }
  return target;
}

function isUnsafeAddress(address,classifyAddress){
  if(typeof classifyAddress!=='function') throw new Error('SAFE_NETWORK_CLASSIFIER_REQUIRED: an address classifier is required.');
  return classifyAddress(address);
}

export function createConnectionTimeLookup({
  allowPrivate=false,
  lookup=dns.lookup,
  classifyAddress
}={}){
  if(typeof lookup!=='function') throw new Error('SAFE_NETWORK_LOOKUP_INVALID: DNS lookup function is required.');
  if(typeof classifyAddress!=='function') throw new Error('SAFE_NETWORK_CLASSIFIER_REQUIRED: an address classifier is required.');

  return async function resolve(hostname, options={}){
    const host=String(hostname);
    const literalFamily=net.isIP(host);
    if(literalFamily){
      const risk=isUnsafeAddress(host,classifyAddress);
      if(risk && !allowPrivate){
        throw new Error('SAFE_NETWORK_CONNECTION_BLOCKED: '+risk);
      }
      return {address:host,family:literalFamily};
    }

    let addresses;
    try{
      addresses=await lookup(host,{all:true,verbatim:true});
    }catch(error){
      throw new Error('SAFE_NETWORK_CONNECTION_DNS_FAILED: '+String(error?.message||error));
    }

    if(!Array.isArray(addresses) || addresses.length===0){
      throw new Error('SAFE_NETWORK_CONNECTION_DNS_EMPTY: hostname resolved to no addresses.');
    }

    if(!allowPrivate){
      for(const item of addresses){
        const risk=isUnsafeAddress(item.address,classifyAddress);
        if(risk) throw new Error('SAFE_NETWORK_CONNECTION_BLOCKED: '+risk);
      }
    }

    const preferredFamily=Number(options?.family||0);
    const selected=(preferredFamily===4 || preferredFamily===6)
      ? addresses.find(item=>Number(item.family)===preferredFamily)
      : addresses[0];

    if(!selected){
      throw new Error('SAFE_NETWORK_CONNECTION_DNS_FAMILY_UNAVAILABLE: resolved addresses do not match the requested family.');
    }

    const selectedRisk=isUnsafeAddress(selected.address,classifyAddress);
    if(selectedRisk && !allowPrivate){
      throw new Error('SAFE_NETWORK_CONNECTION_BLOCKED: '+selectedRisk);
    }

    return {address:selected.address,family:Number(selected.family)};
  };
}

function buildHeaders(input={}){
  const headers={};
  for(const [key,value] of Object.entries(input||{})){
    headers[key]=value;
  }
  if(!Object.keys(headers).some(key=>key.toLowerCase()==='user-agent')){
    headers['user-agent']='WITNESS safe network client/0.5';
  }
  return headers;
}

export async function safeFetch(url,{
  method='GET',
  headers={},
  timeoutMs=10_000,
  allowPrivate=false,
  lookup=dns.lookup,
  classifyAddress,
  maxBodyBytes=16*1024*1024
}={}){
  const target=parseTarget(url);
  const connectionLookup=createConnectionTimeLookup({allowPrivate,lookup,classifyAddress});
  const transport=target.protocol==='https:' ? https : http;
  const transportHostname=target.hostname.replace(/^\[(.*)\]$/,'$1');
  const requestPath=(target.pathname||'/')+(target.search||'');

  return await new Promise((resolve,reject)=>{
    let settled=false;
    const controllerTimer=setTimeout(()=>{
      try{request.destroy(new Error('SAFE_NETWORK_TIMEOUT: request exceeded timeout.'));}catch{}
    },timeoutMs);

    const finish=(fn,value)=>{
      if(settled) return;
      settled=true;
      clearTimeout(controllerTimer);
      fn(value);
    };

    const request=transport.request({
      protocol:target.protocol,
      hostname:transportHostname,
      port:target.port || undefined,
      method:String(method).toUpperCase(),
      path:requestPath,
      headers:buildHeaders(headers),
      lookup:(hostname,options,callback)=>{
        connectionLookup(hostname,options)
          .then(result=>{
            if(options?.all) callback(null,[{address:result.address,family:result.family}]);
            else callback(null,result.address,result.family);
          })
          .catch(error=>callback(error));
      },
      servername:transportHostname
    },response=>{
      const chunks=[];
      let total=0;
      response.on('data',chunk=>{
        total+=chunk.length;
        if(total<=maxBodyBytes) chunks.push(chunk);
        else {
          try{request.destroy(new Error('SAFE_NETWORK_BODY_LIMIT: response exceeded maximum body size.'));}catch{}
        }
      });
      response.on('end',()=>{
        if(total>maxBodyBytes){
          finish(reject,new Error('SAFE_NETWORK_BODY_LIMIT: response exceeded maximum body size.'));
          return;
        }
        const body=Buffer.concat(chunks,total);
        const headersOut=new Headers();
        for(const [key,value] of Object.entries(response.headers||{})){
          if(Array.isArray(value)) for(const item of value) headersOut.append(key,String(item));
          else if(value!==undefined) headersOut.set(key,String(value));
        }
        const result=new Response(body,{status:response.statusCode||0,statusText:response.statusMessage||'',headers:headersOut});
        Object.defineProperty(result,'url',{value:target.toString(),enumerable:true});
        finish(resolve,result);
      });
      response.on('error',error=>finish(reject,error));
    });

    request.on('error',error=>finish(reject,error));
    request.end();
  });
}
