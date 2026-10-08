import { assertSafeNetworkTarget, isPrivateAddress } from './authorization.js';
import { safeFetch } from './safe-network.js';

export async function probeTarget(url,{timeoutMs=10_000,allowPrivate=false}={}){
  const target=await assertSafeNetworkTarget(url,{allowPrivate});
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
    const response=await safeFetch(target.origin,{timeoutMs,allowPrivate,classifyAddress:isPrivateAddress,headers:{'user-agent':'WITNESS target probe/0.5'}});
    const body=await response.text().catch(()=> '');
    const title=(body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]||'').replace(/\s+/g,' ').trim().slice(0,240);
    return {origin:target.origin,status:response.status,ok:response.ok,redirected:response.status>=300&&response.status<400,title,contentType:response.headers.get('content-type')||null};
  } finally {clearTimeout(timer);}
}
