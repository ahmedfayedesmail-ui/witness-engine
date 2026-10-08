import { assertSafeNetworkTarget } from './authorization.js';
import { safeRequest } from './safe-network.js';

function absUrl(base, raw){try{return new URL(raw,base).href.split('#')[0];}catch{return null;}}
function sameOrigin(a,b){try{return new URL(a).origin===new URL(b).origin;}catch{return false;}}
async function getText(url,{timeoutMs=10_000,allowPrivate=false}={}){
  try{
    const response=await safeRequest(url,{method:'GET',timeoutMs,maxResponseBytes:512*1024,allowPrivate,headers:{'user-agent':'WITNESS discovery/0.5'}});
    if(response.status < 200 || response.status >= 300) return null;
    return response.body;
  }catch{return null;}
}
function locs(xml){return [...String(xml||'').matchAll(/<loc>([\s\S]*?)<\/loc>/gi)].map(m=>m[1].trim()).filter(Boolean);}

export async function discoverWebRoutes(startUrl,{maxRoutes=250,allowPrivate=false}={}){
  const target=await assertSafeNetworkTarget(startUrl,{allowPrivate});
  const origin=target.origin;
  const routes=new Set([origin]);
  const sitemapCandidates=[`${origin}/sitemap.xml`];
  const robots=await getText(`${origin}/robots.txt`,{allowPrivate});
  if(robots){
    for(const line of robots.split(/\r?\n/)){
      const m=line.match(/^\s*Sitemap:\s*(\S+)/i); if(m){const u=absUrl(origin,m[1]);if(u&&sameOrigin(origin,u))sitemapCandidates.push(u);}
    }
  }
  const queue=[...new Set(sitemapCandidates)]; const seen=new Set();
  while(queue.length && routes.size<maxRoutes){
    const sitemap=queue.shift(); if(seen.has(sitemap))continue; seen.add(sitemap);
    const xml=await getText(sitemap,{allowPrivate}); if(!xml)continue;
    for(const loc of locs(xml)){
      const u=absUrl(origin,loc); if(!u||!sameOrigin(origin,u))continue;
      if(/<sitemapindex/i.test(xml)){if(!seen.has(u))queue.push(u);}
      else routes.add(u);
      if(routes.size>=maxRoutes)break;
    }
  }
  return {schema:'witness-web-discovery.v1',origin,robotsFound:Boolean(robots),sitemapsChecked:[...seen],routes:[...routes].slice(0,maxRoutes)};
}
