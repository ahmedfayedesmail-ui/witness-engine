import { assertSafeNetworkTarget, validateAuthorization } from './authorization.js';

export async function assertScanTarget({url,authorization=null,repo=null,mode='full',allowPrivate=false,discoveryOnly=false}={}){
  await assertSafeNetworkTarget(url,{allowPrivate:Boolean(allowPrivate || authorization?.authorizationType==='local-repository')});
  if(discoveryOnly) throw new Error('Public discovery crawling is not enabled. Use `witness target probe` for a minimal read-only preflight, or verify the target before scanning.');
  if(authorization){
    validateAuthorization(authorization,{url,requiredScopes:['read','safe-exploration']});
    return {authorized:true,authorizationType:authorization.authorizationType,scopes:authorization.scopes};
  }
  if(repo && allowPrivate){
    throw new Error('A repository path alone does not authorize network scanning. Create an explicit local authorization grant first.');
  }
  throw new Error('WITNESS requires target authorization. Verify the domain or create an explicit local-repository grant before scanning.');
}


export function normalizeNavigationOrigins({targetUrl, allowedOrigins=[]} = {}) {
  const origins = new Set();
  try { origins.add(new URL(String(targetUrl)).origin); } catch {}
  for (const value of Array.isArray(allowedOrigins) ? allowedOrigins : []) {
    try {
      const parsed = new URL(String(value));
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') origins.add(parsed.origin);
    } catch {}
  }
  return origins;
}

export function isNavigationOriginAllowed(url, {targetUrl, allowedOrigins=[]} = {}) {
  let origin;
  try { origin = new URL(String(url)).origin; } catch { return false; }
  return normalizeNavigationOrigins({targetUrl, allowedOrigins}).has(origin);
}
