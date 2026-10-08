import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
async function classifyRestrictedAddress(address) { return (await import('./authorization.js')).isPrivateAddress(address); }

function normalizeHostname(hostname) {
  return String(hostname || '').replace(/^\[(.*)\]$/, '$1');
}

export async function resolveSafeConnectionAddress(url, {allowPrivate=false, lookup=dns.lookup} = {}) {
  const parsed = url instanceof URL ? url : new URL(String(url));
  const hostname = normalizeHostname(parsed.hostname);
  if (!hostname) throw new Error('Network request requires a hostname.');

  const literalRisk = await classifyRestrictedAddress(hostname);
  if (literalRisk && !allowPrivate) throw new Error('Network request target resolves to a restricted network address (' + literalRisk + ').');

  if (net.isIP(hostname)) {
    return {hostname, address:hostname, family:net.isIP(hostname)};
  }

  let addresses;
  try {
    addresses = await lookup(hostname, {all:true, verbatim:true});
  } catch (error) {
    throw new Error('Network request DNS lookup failed: ' + String(error?.message || error));
  }
  const candidates = (Array.isArray(addresses) ? addresses : []).map(item => ({
    address:String(item.address),
    family:Number(item.family) || net.isIP(String(item.address))
  })).filter(item => net.isIP(item.address));

  if (!candidates.length) throw new Error('Network request DNS lookup returned no usable addresses.');

  const allowed = [];
  for (const item of candidates) {
    if (allowPrivate || !(await classifyRestrictedAddress(item.address))) allowed.push(item);
  }
  if (!allowed.length) throw new Error('Network request DNS resolves only to restricted network addresses.');

  const selected = allowed[0];
  return {hostname, address:selected.address, family:selected.family};
}

export async function safeRequest(url, {
  method='GET',
  headers={},
  timeoutMs=10_000,
  maxResponseBytes=4 * 1024 * 1024,
  allowPrivate=false,
  lookupResolver=dns.lookup
} = {}) {
  const parsed = url instanceof URL ? url : new URL(String(url));
  if (!['http:','https:'].includes(parsed.protocol)) throw new Error('Network request must use HTTP or HTTPS.');
  const safeMethod = String(method).toUpperCase();
  const resolved = await resolveSafeConnectionAddress(parsed, {allowPrivate, lookup:lookupResolver});
  const transport = parsed.protocol === 'https:' ? https : http;

  return await new Promise((resolve, reject) => {
    let settled = false;
    let bytes = 0;
    const chunks = [];
    const requestHeaders = {...headers};

    const req = transport.request({
      protocol: parsed.protocol,
      hostname:resolved.hostname,
      port:parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
      path:parsed.pathname + parsed.search,
      method:safeMethod,
      headers:requestHeaders,
      lookup(_hostname, options, callback) {
        if (options?.all) callback(null, [{address:resolved.address, family:resolved.family}]);
        else callback(null, resolved.address, resolved.family);
      },
      ...(parsed.protocol === 'https:' ? {servername:resolved.hostname} : {}),
      timeout:timeoutMs
    }, response => {
      response.on('data', chunk => {
        bytes += Buffer.byteLength(chunk);
        if (bytes > maxResponseBytes) {
          response.destroy(new Error('Network response exceeded the configured size limit.'));
          return;
        }
        chunks.push(Buffer.from(chunk));
      });
      response.on('error', error => {
        if (settled) return;
        settled = true;
        reject(error);
      });
      response.on('end', () => {
        if (settled) return;
        settled = true;
        resolve({
          status:response.statusCode || 0,
          headers:Object.fromEntries(Object.entries(response.headers).map(([key,value]) => [key, Array.isArray(value) ? value.join(', ') : String(value ?? '')])),
          body:Buffer.concat(chunks).toString('utf8'),
          url:parsed.href,
          address:resolved.address,
          family:resolved.family,
          truncated:false
        });
      });
    });

    req.on('timeout', () => req.destroy(new Error('Network request timed out after ' + timeoutMs + 'ms.')));
    req.on('error', error => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    req.end();
  });
}
