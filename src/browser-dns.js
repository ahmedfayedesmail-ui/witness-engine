import dns from 'node:dns/promises';
import net from 'node:net';
import { isPrivateAddress } from './authorization.js';

function originTarget(url){
  let parsed;
  try{
    parsed=new URL(String(url||''));
  }catch{
    throw new Error('BROWSER_DNS_TARGET_INVALID: origin must be a valid absolute HTTP(S) URL.');
  }
  if(!['http:','https:'].includes(parsed.protocol)){
    throw new Error('BROWSER_DNS_TARGET_INVALID: only HTTP(S) origins can be pinned.');
  }
  if(parsed.username || parsed.password){
    throw new Error('BROWSER_DNS_TARGET_CREDENTIALS_FORBIDDEN: resolver targets must not contain userinfo.');
  }
  return parsed;
}

function ruleAddress(address){
  return net.isIP(address)===6 ? '['+address+']' : address;
}

export async function buildChromiumHostResolverRules(
  urls=[],
  {allowPrivate=false,lookup=dns.lookup}={}
){
  if(typeof lookup!=='function') throw new Error('BROWSER_DNS_LOOKUP_INVALID: DNS lookup function is required.');
  const hosts=new Map();

  for(const value of Array.isArray(urls)?urls:[]){
    const parsed=originTarget(value);
    const hostname=parsed.hostname.replace(/^\[(.*)\]$/,'$1').toLowerCase();
    if(!hostname || net.isIP(hostname)) continue;
    hosts.set(hostname,true);
  }

  const rules=[];
  for(const hostname of hosts.keys()){
    let addresses;
    try{
      addresses=await lookup(hostname,{all:true,verbatim:true});
    }catch(error){
      throw new Error('BROWSER_DNS_RESOLUTION_FAILED: '+hostname+': '+String(error?.message||error));
    }

    if(!Array.isArray(addresses) || addresses.length===0){
      throw new Error('BROWSER_DNS_RESOLUTION_EMPTY: '+hostname);
    }

    if(!allowPrivate){
      for(const item of addresses){
        const risk=isPrivateAddress(item.address);
        if(risk){
          throw new Error('BROWSER_DNS_PRIVATE_ADDRESS: '+hostname+': '+risk);
        }
      }
    }

    const selected=addresses.find(item=>net.isIP(item.address)===4) || addresses[0];
    const selectedRisk=isPrivateAddress(selected.address);
    if(selectedRisk && !allowPrivate){
      throw new Error('BROWSER_DNS_PRIVATE_ADDRESS: '+hostname+': '+selectedRisk);
    }

    rules.push('MAP '+hostname+' '+ruleAddress(selected.address));
  }

  return rules.join(',');
}

export function chromiumDnsLaunchArgs(hostResolverRules){
  if(!hostResolverRules) return [];
  return [
    '--host-resolver-rules='+hostResolverRules,
    '--host-resolver-retry-attempts=0'
  ];
}
