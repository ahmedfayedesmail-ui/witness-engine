import { assertSafeNetworkTarget } from './authorization.js';
import { safeRequest } from './safe-network.js';

export async function probeTarget(url,{timeoutMs=10_000,allowPrivate=false}={}){
  const target=await assertSafeNetworkTarget(url,{allowPrivate});
  const response=await safeRequest(target.origin,{method:'GET',timeoutMs,maxResponseBytes:512*1024,allowPrivate,headers:{'user-agent':'WITNESS target probe/0.5'}});
  const body=response.body;
  const title=(body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]||'').replace(/\s+/g,' ').trim().slice(0,240);
  return {origin:target.origin,status:response.status,ok:response.status>=200&&response.status<300,redirected:response.status>=300&&response.status<400,title,contentType:response.headers['content-type']||null};
}
