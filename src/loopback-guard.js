// Shared by the control plane (src/dashboard.js) and the owner console (src/owner-console.js).
// Loopback binding alone does not stop other web pages: DNS rebinding sends a foreign Host,
// and "simple" cross-site POSTs (text/plain, no preflight) send a foreign or missing Origin.
export const LOOPBACK_BIND_HOSTS = Object.freeze(['127.0.0.1', 'localhost', '::1']);

export function loopbackHosts(port){return new Set([`127.0.0.1:${port}`,`localhost:${port}`,`[::1]:${port}`]);}

export function requestGuard(req,allowedHosts){
  const reqHost=String(req.headers.host||'').toLowerCase();
  if(!allowedHosts.has(reqHost)) return {status:421,error:'Host not allowed for the local control plane.'};
  if(req.method!=='GET'&&req.method!=='HEAD'){
    const origin=req.headers.origin;
    if(origin!==undefined&&!allowedHosts.has(String(origin).toLowerCase().replace(/^http:\/\//,''))) return {status:403,error:'Cross-origin requests are not allowed.'};
    if(String(req.headers['sec-fetch-site']||'').toLowerCase()==='cross-site') return {status:403,error:'Cross-origin requests are not allowed.'};
    if(!/^application\/json(\s*;|$)/i.test(String(req.headers['content-type']||''))) return {status:415,error:'Requests must use Content-Type: application/json.'};
  }
  return null;
}
