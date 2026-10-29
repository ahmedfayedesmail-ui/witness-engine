import fs from 'node:fs/promises';
import { parseReadOnlyBackends, readOnlyRewrite } from './operation-safety.js';

// Network write guard (enforce mode, partial protection). While WITNESS drives a browser:
// - HTTP requests other than GET, HEAD and OPTIONS are aborted unless an owner-supplied
//   allowlist entry marks them as a read-style POST on the authorized origin. An allowlisted
//   POST answered with a method-preserving redirect (307/308) is not followed.
// - WebSocket, WebSocketStream, WebTransport and WebRTC (RTCPeerConnection) connections are refused
//   in every page and worker realm the runtime can reach before page scripts run. Realms it cannot
//   reach are not allowed to start.
// The guard does not make a scan write-free. See WRITE_GUARD_LIMITATIONS.

export const WRITE_ALLOWLIST_SCHEMA = 'witness-write-allowlist.v1';
export const SAFE_REQUEST_METHODS = Object.freeze(['GET', 'HEAD', 'OPTIONS']);
export const MAX_INSPECTED_BODY_BYTES = 64 * 1024;
export const MAX_ALLOWLISTED_BODY_BYTES = 1024 * 1024;
export const GUARD_BINDING = '__witnessGuardBlocked';
const MAX_ALLOWLIST_ENTRIES = 100;

export const WRITE_GUARD_LIMITATIONS = Object.freeze([
  'GET, HEAD and OPTIONS requests are blocked only when the URL names a state-changing action (logout, delete, reset, add, ...) or, with --get-policy declared-only, when an API read was not declared. Other GET requests are sent (API reads are recorded as unverified), so an operation that changes state on GET without saying so in its URL is reached under the default observe policy.',
  'Allowlisted POST endpoints are trusted to be read-only. The guard checks method, origin, path, method-override markers and the GraphQL operation type, not what the server does.',
  'WebSockets are refused by replacing WebSocket and WebSocketStream in page and worker realms before page scripts run, not at the network layer. Chrome DevTools Protocol URL blocking does not cover WebSockets.',
  'WebRTC (RTCPeerConnection) and WebTransport are refused the same way, by replacing their constructors before page scripts run, not at the network layer. Apps that need them (calls, live media, data channels) are scanned with reduced fidelity.',
  'Requests the browser sends outside a page or worker, such as Reporting API and NEL uploads, were not tested.'
]);
const PLAYWRIGHT_WORKER_LIMITATION = 'Playwright runtime: dedicated and shared workers cannot be guarded, so none is started and the page sees an error. Apps that need workers are scanned with reduced fidelity; the native runtime guards workers instead.';

function guardError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// Paths that servers may route differently from the URL parser: matrix parameters, empty
// segments and encoded separators. Never allowlisted, never matched.
const AMBIGUOUS_PATH = /;|\/\/|%2f|%5c|%2e|\\/i;

// Allowlist entries are POST-only, path-scoped and apply only to the authorized origin.
// PUT, PATCH and DELETE can never be allowlisted.
export function parseWriteAllowlist(value) {
  if (value === null || value === undefined) return Object.freeze([]);
  if (!value || value.schema !== WRITE_ALLOWLIST_SCHEMA || !Array.isArray(value.entries)) {
    throw guardError('WRITE_ALLOWLIST_INVALID', 'Write allowlist must be a ' + WRITE_ALLOWLIST_SCHEMA + ' object with an entries array.');
  }
  if (value.entries.length > MAX_ALLOWLIST_ENTRIES) throw guardError('WRITE_ALLOWLIST_INVALID', 'Write allowlist has more than ' + MAX_ALLOWLIST_ENTRIES + ' entries.');
  return Object.freeze(value.entries.map((entry, index) => {
    const where = 'Write allowlist entry ' + index;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw guardError('WRITE_ALLOWLIST_INVALID', where + ' must be an object.');
    if (entry.method !== 'POST') throw guardError('WRITE_ALLOWLIST_INVALID', where + ': only POST can be allowlisted.');
    const path = String(entry.path || '');
    if (!/^\/[A-Za-z0-9._~!$&'()+,=:@%/-]*(\/\*)?$/.test(path) || path.includes('..') || path.includes('*') && !path.endsWith('/*') || AMBIGUOUS_PATH.test(path.replace(/\/\*$/, ''))) {
      throw guardError('WRITE_ALLOWLIST_INVALID', where + ': path must be an absolute path without ";", "//" or encoded separators, optionally ending in /*.');
    }
    if (entry.graphql !== undefined && entry.graphql !== null && entry.graphql !== 'query-only') throw guardError('WRITE_ALLOWLIST_INVALID', where + ': graphql must be "query-only" when set.');
    if (typeof entry.reason !== 'string' || !entry.reason.trim()) throw guardError('WRITE_ALLOWLIST_INVALID', where + ': a reason is required.');
    return Object.freeze({method: 'POST', path, graphql: entry.graphql || null, reason: entry.reason.trim().slice(0, 200)});
  }));
}

export async function readWriteAllowlist(file) {
  if (!file) return Object.freeze([]);
  const raw = await fs.readFile(file, 'utf8');
  if (Buffer.byteLength(raw) > 256 * 1024) throw guardError('WRITE_ALLOWLIST_INVALID', 'Write allowlist file is too large.');
  return parseWriteAllowlist(JSON.parse(raw));
}

// The whole policy file: same-origin allowlist entries plus optional declared read-only backends.
export async function readWritePolicy(file) {
  if (!file) return Object.freeze({allowlist: Object.freeze([]), readOnlyBackends: Object.freeze([]), declaredReads: Object.freeze([])});
  const raw = await fs.readFile(file, 'utf8');
  if (Buffer.byteLength(raw) > 256 * 1024) throw guardError('WRITE_ALLOWLIST_INVALID', 'Write allowlist file is too large.');
  const value = JSON.parse(raw);
  return Object.freeze({allowlist: parseWriteAllowlist(value), readOnlyBackends: parseReadOnlyBackends(value), declaredReads: parseDeclaredReads(value)});
}

function pathMatches(entryPath, pathname) {
  if (entryPath.endsWith('/*')) {
    const prefix = entryPath.slice(0, -1);
    return pathname.startsWith(prefix) && pathname.length > prefix.length;
  }
  return pathname === entryPath;
}

// GraphQL source with string contents and comments removed, so that "mutation" inside a value
// or comment does not count and a "#" inside a string cannot hide the rest of a line. Returns
// null when a string is not terminated: the guard does not guess how the server would read it.
export function graphqlSignificantText(source) {
  const text = String(source);
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text.startsWith('"""', i)) {
      i += 3;
      for (;;) {
        if (i >= text.length) return null;
        if (text.startsWith('\\"""', i)) { i += 4; continue; }
        if (text.startsWith('"""', i)) { i += 3; break; }
        i += 1;
      }
      out += ' "" ';
      continue;
    }
    const ch = text[i];
    if (ch === '"') {
      i += 1;
      for (;;) {
        if (i >= text.length || text[i] === '\n' || text[i] === '\r') return null;
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i] === '"') { i += 1; break; }
        i += 1;
      }
      out += ' "" ';
      continue;
    }
    if (ch === '#') {
      while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i += 1;
      out += ' ';
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

const WRITE_OPERATION_WORD = /\b(?:mutation|subscription)\b/;
// Over GET, only an operation definition counts, so a search for "mutation testing" is not one.
const WRITE_OPERATION_DEFINITION = /\b(?:mutation|subscription)\b[^{}]*\{/;

function operationDecision(query) {
  if (typeof query !== 'string' || !query.trim()) return 'graphql-not-query-only';
  const significant = graphqlSignificantText(query);
  if (significant === null) return 'graphql-unparsable';
  if (!significant.trim() || WRITE_OPERATION_WORD.test(significant)) return 'graphql-not-query-only';
  return null;
}

// JSON.parse keeps the last of two equal keys; a server may keep the first. Bodies with
// duplicate keys (after unescaping) are therefore ambiguous. Call only on valid JSON.
export function hasDuplicateJsonKeys(text) {
  const stack = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      const raw = text.slice(i, j + 1);
      i = j + 1;
      const top = stack[stack.length - 1];
      if (top?.type === 'object' && top.expectKey) {
        let key;
        try { key = JSON.parse(raw); } catch { return true; }
        if (top.keys.has(key)) return true;
        top.keys.add(key);
        top.expectKey = false;
      }
      continue;
    }
    if (ch === '{') stack.push({type: 'object', keys: new Set(), expectKey: true});
    else if (ch === '[') stack.push({type: 'array'});
    else if (ch === '}' || ch === ']') stack.pop();
    else if (ch === ',' && stack[stack.length - 1]?.type === 'object') stack[stack.length - 1].expectKey = true;
    i += 1;
  }
  return false;
}

const GRAPHQL_REQUEST_FIELDS = new Set(['query', 'operationName', 'variables', 'extensions']);
const PERSISTED_QUERY_FIELDS = new Set(['id', 'documentId', 'doc_id', 'queryId', 'hash', 'sha256Hash']);

// Why a GraphQL body is not a plain query, or null when every operation is a query with visible
// text. Persisted queries (the server runs a stored document the guard cannot see), duplicate
// keys, unknown fields, mutations, subscriptions and unparsable bodies are all refused.
export function graphqlBodyDecision(postData, contentType = '') {
  if (typeof postData !== 'string' || !postData.trim()) return 'graphql-not-query-only';
  if (Buffer.byteLength(postData) > MAX_INSPECTED_BODY_BYTES) return 'graphql-body-too-large';
  if (/application\/graphql/i.test(contentType)) return operationDecision(postData);
  let body;
  try { body = JSON.parse(postData); } catch { return 'graphql-not-query-only'; }
  if (hasDuplicateJsonKeys(postData)) return 'graphql-duplicate-keys';
  const operations = Array.isArray(body) ? body : [body];
  if (!operations.length) return 'graphql-not-query-only';
  for (const operation of operations) {
    if (!operation || typeof operation !== 'object' || Array.isArray(operation)) return 'graphql-not-query-only';
    for (const key of Object.keys(operation)) {
      if (PERSISTED_QUERY_FIELDS.has(key)) return 'graphql-persisted-query';
      if (!GRAPHQL_REQUEST_FIELDS.has(key)) return 'graphql-unexpected-field';
    }
    if (operation.extensions && typeof operation.extensions === 'object' && 'persistedQuery' in operation.extensions) return 'graphql-persisted-query';
    const reason = operationDecision(operation.query);
    if (reason) return reason;
  }
  return null;
}

export function isGraphqlQueryOnly(postData, contentType = '') {
  return graphqlBodyDecision(postData, contentType) === null;
}

function graphqlWriteOverGet(target) {
  for (const query of target.searchParams.getAll('query')) {
    const significant = graphqlSignificantText(query);
    if (significant !== null && WRITE_OPERATION_DEFINITION.test(significant)) return true;
  }
  return false;
}

const METHOD_OVERRIDE_HEADERS = ['x-http-method-override', 'x-http-method', 'x-method-override'];
const METHOD_OVERRIDE_FIELD = /(?:^|[^A-Za-z0-9_])_method(?![A-Za-z0-9_])/i;

// Rails, Laravel, Symfony and method-override middleware turn a POST carrying one of these
// into PUT, PATCH or DELETE, so an allowlisted POST that carries one is refused.
function hasMethodOverride(target, headers, postData) {
  if (METHOD_OVERRIDE_HEADERS.some((name) => headers[name] !== undefined)) return true;
  if ([...target.searchParams.keys()].some((key) => key.toLowerCase() === '_method')) return true;
  if (typeof postData !== 'string' || !postData) return false;
  if (METHOD_OVERRIDE_FIELD.test(postData)) return true;
  try { return METHOD_OVERRIDE_FIELD.test(decodeURIComponent(postData.replace(/\+/g, ' '))); } catch { return false; }
}

export function evaluateRequest({method, url, postData = null, contentType = '', headers = {}, bodyUnavailable = false} = {}, {allowedOrigin, allowlist = [], readOnlyBackends = []} = {}) {
  const verb = String(method || 'GET').toUpperCase();
  let target = null;
  try { target = new URL(url); } catch {}
  if (SAFE_REQUEST_METHODS.includes(verb)) {
    if (target && graphqlWriteOverGet(target)) return {allowed: false, reason: 'graphql-write-over-get'};
    return {allowed: true, reason: 'safe-method'};
  }
  if (!target) return {allowed: false, reason: 'unparsable-url'};
  if (!['http:', 'https:'].includes(target.protocol)) return {allowed: false, reason: 'write-non-http-scheme'};
  if (target.origin !== allowedOrigin) {
    // A declared read-only backend (another origin, such as a PostgREST API) can turn the POST into a
    // GET the backend runs read-only; anything it does not cover stays blocked.
    const rewrite = readOnlyRewrite({method: verb, url, postData, headers, bodyUnavailable, maxBodyBytes: MAX_INSPECTED_BODY_BYTES}, readOnlyBackends);
    return rewrite || {allowed: false, reason: 'write-to-other-origin'};
  }
  if (verb !== 'POST') return {allowed: false, reason: 'write-method'};
  if (AMBIGUOUS_PATH.test(target.pathname)) return {allowed: false, reason: 'ambiguous-path'};
  const entry = allowlist.find((candidate) => pathMatches(candidate.path, target.pathname));
  if (!entry) return {allowed: false, reason: 'write-not-allowlisted'};
  if (bodyUnavailable) return {allowed: false, reason: 'body-not-inspectable'};
  if (typeof postData === 'string' && Buffer.byteLength(postData) > MAX_ALLOWLISTED_BODY_BYTES) return {allowed: false, reason: 'body-too-large'};
  const lowerHeaders = Object.fromEntries(Object.entries(headers || {}).map(([key, value]) => [key.toLowerCase(), value]));
  if (hasMethodOverride(target, lowerHeaders, postData)) return {allowed: false, reason: 'method-override'};
  if (entry.graphql === 'query-only') {
    const reason = graphqlBodyDecision(postData, contentType || lowerHeaders['content-type'] || '');
    if (reason) return {allowed: false, reason};
  }
  return {allowed: true, reason: 'allowlisted-read-post', allowlistPath: entry.path};
}

// --- Realm guard: WebSocket, WebSocketStream, service workers and unguardable workers ---------

// Script run in a page or worker realm before its own scripts. Refused connections behave like
// a failed handshake (error, then close 1006) without touching the network. Every refusal is
// reported through GUARD_BINDING with a random id, so a report seen by two sessions counts once.
export function realmGuardSource({webSocket = true, webSocketStream = true, webTransport = true, webRtc = true, serviceWorker = false, workers = 'allow'} = {}) {
  const parts = [];
  if (webSocket) parts.push(`class WebSocket extends EventTarget{constructor(url){super();this.url=String(url);this.readyState=0;this.protocol='';this.extensions='';this.bufferedAmount=0;this.binaryType='blob';this.onopen=null;this.onmessage=null;this.onerror=null;this.onclose=null;report('websocket',this.url);
setTimeout(()=>{this.readyState=3;const e=new Event('error');if(typeof this.onerror==='function')this.onerror(e);this.dispatchEvent(e);const c=new CloseEvent('close',{code:1006,reason:'Blocked by the WITNESS write guard',wasClean:false});if(typeof this.onclose==='function')this.onclose(c);this.dispatchEvent(c);},0);}
send(){if(this.readyState===0)throw new DOMException("Failed to execute 'send' on 'WebSocket': Still in CONNECTING state.",'InvalidStateError');}close(){}}
for(const [k,v] of [['CONNECTING',0],['OPEN',1],['CLOSING',2],['CLOSED',3]]){Object.defineProperty(WebSocket,k,{value:v});Object.defineProperty(WebSocket.prototype,k,{value:v});}
lock('WebSocket',WebSocket);`);
  if (webSocketStream) parts.push(`if('WebSocketStream' in g){class WebSocketStream{constructor(url){this.url=String(url);report('websocketstream',this.url);const err=new DOMException('Blocked by the WITNESS write guard','NetworkError');this.opened=Promise.reject(err);this.closed=Promise.reject(err);this.opened.catch(()=>{});this.closed.catch(()=>{});}close(){}}lock('WebSocketStream',WebSocketStream);}`);
  if (webTransport) parts.push(`if('WebTransport' in g){class WebTransport{constructor(url){this.url=String(url);report('webtransport',this.url);const err=new DOMException('Blocked by the WITNESS write guard','NetworkError');this.ready=Promise.reject(err);this.closed=Promise.reject(err);this.ready.catch(()=>{});this.closed.catch(()=>{});}close(){}}lock('WebTransport',WebTransport);}`);
  // RTCPeerConnection exists only in window realms; the vendor-prefixed name is refused too.
  if (webRtc) parts.push(`for(const name of ['RTCPeerConnection','webkitRTCPeerConnection']){if(typeof g[name]!=='function')continue;const refused=function RTCPeerConnection(){report('webrtc','');throw new DOMException('WebRTC is blocked during WITNESS scans.','NotSupportedError');};lock(name,refused);}`);
  if (serviceWorker) parts.push(`try{const c=g.navigator&&g.navigator.serviceWorker;if(c){Object.defineProperty(c,'register',{value:function register(url){report('service-worker',url);return Promise.reject(new DOMException('Service workers are blocked during WITNESS scans.','SecurityError'));},configurable:false,writable:false});}}catch{}`);
  if (workers !== 'allow') parts.push(`const crossOrigin=(()=>{try{return g.top!==g&&!g.top.location.href;}catch{return true;}})();
const gate=(name,kind)=>{const Original=g[name];if(typeof Original!=='function')return;lock(name,new Proxy(Original,{construct(target,args,newTarget){const refuse=${workers === 'refuse' ? 'true' : "kind==='shared-worker-refused'||crossOrigin"};if(refuse){report(kind,args[0]);throw new DOMException('This worker cannot be guarded by the WITNESS write guard, so it was not started.','SecurityError');}return Reflect.construct(target,args,newTarget);}}));};
gate('Worker','worker-refused');gate('SharedWorker','shared-worker-refused');`);
  return `(()=>{try{const g=globalThis;if(g.__witnessRealmGuard)return;Object.defineProperty(g,'__witnessRealmGuard',{value:true});
const report=(kind,url)=>{try{const b=g.${GUARD_BINDING};if(typeof b==='function')b(JSON.stringify({id:Math.random().toString(36).slice(2)+Date.now().toString(36),kind,url:String(url)}));}catch{}};
const lock=(name,value)=>{try{Object.defineProperty(g,name,{value,configurable:false,writable:false});}catch{}};
${parts.join('\n')}
}catch{}})();`;
}

const REALM_REPORTS = Object.freeze({
  'websocket': {channel: 'websocket', method: 'WEBSOCKET', reason: 'websocket-refused'},
  'websocketstream': {channel: 'websocket', method: 'WEBSOCKET', reason: 'websocket-refused'},
  'webtransport': {channel: 'realtime', method: 'WEBTRANSPORT', reason: 'webtransport-refused'},
  'webrtc': {channel: 'realtime', method: 'WEBRTC', reason: 'webrtc-refused'},
  'service-worker': {channel: 'realm', method: 'SERVICE-WORKER', reason: 'service-worker-refused'},
  'worker-refused': {channel: 'realm', method: 'WORKER', reason: 'worker-unguardable'},
  'shared-worker-refused': {channel: 'realm', method: 'SHARED-WORKER', reason: 'worker-unguardable'}
});

function realmReporter(onBlocked) {
  const seen = new Set();
  return (payload) => {
    let data;
    try { data = JSON.parse(String(payload)); } catch { return; }
    const kind = REALM_REPORTS[data?.kind];
    if (!kind) return;
    if (data.id) {
      if (seen.has(data.id)) return;
      if (seen.size > 10000) seen.clear();
      seen.add(data.id);
    }
    onBlocked({channel: kind.channel, method: kind.method, url: String(data.url || '').slice(0, 2048), resourceType: data.kind, reason: kind.reason});
  };
}

// Playwright: routeWebSocket refuses page and frame sockets (including cross-site frames and
// popups). Playwright cannot run code in a worker before the worker's own script: a paused-worker
// CDP override was tried and lost the race under load, and route interception does not mark
// worker scripts. So every Worker and SharedWorker is refused in the page realm, by an init
// script that runs before page scripts in every frame.
async function installPlaywrightRealmGuard(context, report) {
  await context.exposeBinding(GUARD_BINDING, (_source, payload) => report(payload));
  await context.addInitScript({content: realmGuardSource({webSocket: false, webSocketStream: true, workers: 'refuse'})});
  await context.routeWebSocket(/.*/, async (socket) => {
    report(JSON.stringify({kind: 'websocket', url: socket.url()}));
    try { await socket.close({code: 1008, reason: 'Blocked by the WITNESS write guard'}); } catch {}
  });
  return {preparePage: async () => {}, unguardableWorkers: 'refused', limitations: [PLAYWRIGHT_WORKER_LIMITATION]};
}

function realmGuardFor(context) {
  if (typeof context.installRealmGuard === 'function') {
    return async (report) => {
      await context.installRealmGuard({
        binding: GUARD_BINDING,
        pageSource: realmGuardSource({webSocket: true, webSocketStream: true, serviceWorker: true}),
        workerSource: realmGuardSource({webSocket: true, webSocketStream: true}),
        onReport: report
      });
      return {preparePage: async () => {}, unguardableWorkers: 'none', limitations: []};
    };
  }
  if (['routeWebSocket', 'addInitScript', 'exposeBinding'].every((name) => typeof context[name] === 'function')) {
    return (report) => installPlaywrightRealmGuard(context, report);
  }
  return null;
}

function requestBody(request) {
  let buffer = null;
  try { buffer = typeof request.postDataBuffer === 'function' ? request.postDataBuffer() : null; } catch {}
  if (buffer) return {text: buffer.toString('utf8'), unavailable: false};
  let text = null;
  try { text = request.postData?.() ?? null; } catch {}
  let declared = false;
  try { declared = typeof request.hasPostData === 'function' && request.hasPostData() === true; } catch {}
  return {text, unavailable: declared && text === null};
}

async function handleRoute(route, {allowedOrigin, allowlist, readOnlyBackends, onBlocked, onAllowed, onIntervention, policy = {}, onUnverifiedRead = () => {}}) {
  const request = route.request();
  let decision;
  try {
    const headers = request.headers?.() || {};
    const body = requestBody(request);
    decision = evaluateRequest({method: request.method(), url: request.url(), postData: body.text, bodyUnavailable: body.unavailable, headers, contentType: headers['content-type'] || ''}, {allowedOrigin, allowlist, readOnlyBackends});
  } catch {
    decision = {allowed: false, reason: 'guard-error'};
  }
  const record = {channel: 'http', method: request.method(), url: request.url(), resourceType: request.resourceType?.() || null, reason: decision.reason};
  try {
    if (!decision.allowed) {
      onBlocked(record);
      await route.abort('blockedbyclient');
      return;
    }
    if (decision.reason === 'safe-method') {
      // The method alone does not make an operation a read: decide it by what it is (getOperationDecision).
      const operation = getOperationDecision({method: record.method, url: record.url, resourceType: record.resourceType}, {...policy, allowedOrigin});
      if (!operation.allowed) {
        onBlocked({...record, reason: operation.reason, ...(operation.action ? {action: operation.action} : {})});
        await route.abort('blockedbyclient');
        return;
      }
      if (operation.semantics === 'unverified-read') onUnverifiedRead(record);
      await route.continue();
      return;
    }
    if (decision.reason === 'read-only-rewrite') {
      // The POST is never sent: the same call goes out as GET, which the declared backend runs in a
      // read-only transaction. Needs route.fetch to see the answer; without it, fail closed.
      const operation = {...record, functionName: decision.operation?.functionName || null, enforcement: decision.operation?.enforcement || null};
      if (typeof route.fetch !== 'function') {
        onBlocked({...operation, reason: 'read-only-rewrite-unsupported-runtime'});
        await route.abort('blockedbyclient');
        return;
      }
      let response;
      try {
        response = await route.fetch({method: 'GET', url: decision.rewrite.url, headers: decision.rewrite.headers, postData: undefined, maxRedirects: 0});
      } catch {
        await route.abort('failed');
        return;
      }
      if (response.status() >= 300 && response.status() < 400) {
        onBlocked({...operation, reason: 'read-only-rewrite-redirect'});
        await route.abort('blockedbyclient');
        return;
      }
      // 405 is the backend refusing to write inside the read-only transaction: the function was not a read.
      onIntervention({...operation, reason: response.status() === 405 ? 'read-only-execution-refused' : 'read-only-rewrite', status: response.status()});
      await route.fulfill({response});
      return;
    }
    onAllowed(record);
    // The native runtime pauses every redirect hop again, so continuing is enough there.
    // Playwright does not route redirect hops, so the POST is sent here without following
    // redirects and a method-preserving redirect is refused.
    if (typeof route.fetch !== 'function') {
      await route.continue();
      return;
    }
    let response;
    try {
      response = await route.fetch({maxRedirects: 0});
    } catch {
      await route.abort('failed');
      return;
    }
    if ([307, 308].includes(response.status())) {
      let redirectTo = null;
      try { redirectTo = new URL(response.headers().location, request.url()).href; } catch {}
      onBlocked({...record, reason: 'write-redirect', redirectTo});
      await route.abort('blockedbyclient');
      return;
    }
    await route.fulfill({response});
  } catch {
    // The page or context closed while the request was paused.
  }
}

// Installs the guard on a browser context before any page is created. Without request
// interception or WebSocket refusal the scan must not run. Returns the coverage to record and
// preparePage(), which must be awaited for each page the scan opens before it navigates.
export async function installWriteGuard(context, {allowedOrigin, allowlist = [], readOnlyBackends = [], getPolicy = 'observe', declaredReads = [], isDeclaredRead = () => false, startUrl = null, onBlocked = () => {}, onAllowed = () => {}, onIntervention = () => {}, onUnverifiedRead = () => {}} = {}) {
  if (!GET_POLICIES.includes(getPolicy)) throw guardError('WRITE_GUARD_POLICY_INVALID', 'getPolicy must be one of ' + GET_POLICIES.join(', ') + '.');
  const policy = {getPolicy, declaredReads, isDeclaredRead, startUrl};
  if (!context || typeof context.route !== 'function') {
    throw guardError('WRITE_GUARD_UNAVAILABLE', 'This browser runtime cannot intercept requests, so the network write guard cannot run. The scan was not started.');
  }
  const realmGuard = realmGuardFor(context);
  if (!realmGuard) {
    throw guardError('WRITE_GUARD_UNAVAILABLE', 'This browser runtime cannot refuse WebSocket connections, so the network write guard cannot run. The scan was not started.');
  }
  await context.route('**/*', (route) => handleRoute(route, {allowedOrigin, allowlist, readOnlyBackends, onBlocked, onAllowed, onIntervention, policy, onUnverifiedRead}));
  const realm = await realmGuard(realmReporter(onBlocked));
  return Object.freeze({
    coverage: Object.freeze({
      protection: 'partial',
      httpWrites: 'blocked-unless-allowlisted-read-post',
      getRequests: getPolicy === 'declared-only' ? 'navigation-static-and-declared-reads-only' : 'sent-unless-url-names-state-change; api-reads-recorded-unverified',
      declaredReads: declaredReads.length,
      methodPreservingRedirects: 'not-followed',
      // Declared read-only backends: POST calls re-issued as GET, kept read-only by the backend.
      readOnlyBackends: Object.freeze(readOnlyBackends.map(b => Object.freeze({adapter: b.adapter, origin: b.origin, functions: b.functions.length, tables: (b.tables || []).length, enforcement: 'postgrest-get-read-only-transaction'}))),
      webSockets: 'refused-before-page-scripts',
      webTransport: 'refused-before-page-scripts',
      webRtc: 'refused-before-page-scripts',
      unguardableWorkers: realm.unguardableWorkers,
      limitations: Object.freeze([...WRITE_GUARD_LIMITATIONS, ...realm.limitations])
    }),
    preparePage: realm.preparePage
  });
}

// --- Operation-level GET policy -------------------------------------------------------------
// GET, HEAD and OPTIONS are safe by convention (RFC 9110 9.2.1): a client expectation, not a
// server guarantee. The method lets a request past the write rules above; what is then sent
// depends on the operation:
//   document navigations and static assets          sent (ordinary browsing)
//   reads the owner declared (declaredReads, a declared read-only backend operation, or
//   a business-truth read WITNESS is making)        sent as 'declared-read'
//   a URL whose path or action parameter names a state-changing action
//   (logout, delete, reset, add, save, ...)         not sent ('get-suspected-state-change')
//   any other API read (xhr, fetch, ...)             observe: sent and recorded as 'unverified-read'
//                                                    declared-only: not sent ('read-not-declared')
// The action names are a backstop for URLs that say what they do; an operation that changes state
// without saying so is only kept out by --get-policy declared-only.

export const GET_POLICIES = Object.freeze(['observe', 'declared-only']);
const STATIC_TYPES = new Set(['stylesheet', 'image', 'media', 'font', 'script', 'texttrack', 'manifest']);
const STATE_CHANGING_ACTIONS = new Set([
  'logout', 'signout', 'logoff', 'signoff', 'delete', 'remove', 'destroy', 'purge', 'erase', 'wipe', 'reset', 'revoke',
  'cancel', 'unsubscribe', 'subscribe', 'deactivate', 'activate', 'disable', 'enable', 'approve', 'reject', 'confirm',
  'accept', 'decline', 'submit', 'checkout', 'pay', 'purchase', 'buy', 'transfer', 'withdraw', 'refund', 'charge', 'add',
  'insert', 'update', 'save', 'upload', 'toggle', 'vote', 'follow', 'unfollow', 'invite', 'ban', 'unban', 'restore',
  'publish', 'unpublish', 'send', 'increment', 'decrement'
]);
// Query parameters that name the operation a URL performs (?action=delete, ?op=reset).
const ACTION_KEYS = new Set(['action', 'op', 'operation', 'cmd', 'command', 'do', 'task', 'method']);

function actionTokens(text) {
  const words = String(text || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  // "log out", "sign-out": adjacent words also count joined.
  return [...words, ...words.slice(1).map((w, i) => words[i] + w)];
}

/** The state-changing action a URL names in its path or action parameters, or null. */
export function mutatingActionIn(url) {
  let target;
  try { target = url instanceof URL ? url : new URL(url); } catch { return null; }
  let pathname = target.pathname;
  try { pathname = decodeURIComponent(pathname); } catch {}
  const tokens = actionTokens(pathname);
  for (const [key, value] of target.searchParams) {
    if (ACTION_KEYS.has(key.toLowerCase())) tokens.push(...actionTokens(value));
    else if (value === '') tokens.push(...actionTokens(key));
  }
  return tokens.find(t => STATE_CHANGING_ACTIONS.has(t)) || null;
}

function sameDocument(target, other) {
  if (!other) return false;
  try { const o = new URL(other); return o.origin === target.origin && o.pathname === target.pathname && o.search === target.search; } catch { return false; }
}

/**
 * Decide a GET, HEAD or OPTIONS request by its operation. Returns {allowed, semantics} or
 * {allowed:false, reason, semantics, action?}. The start URL the operator chose is always opened.
 */
export function getOperationDecision({method = 'GET', url, resourceType = null} = {}, {getPolicy = 'observe', declaredReads = [], isDeclaredRead = () => false, allowedOrigin = null, startUrl = null} = {}) {
  const verb = String(method || 'GET').toUpperCase();
  if (verb === 'OPTIONS') return {allowed: true, semantics: 'preflight'};
  let target;
  try { target = new URL(url); } catch { return {allowed: true, semantics: 'unclassified'}; }
  const type = String(resourceType || 'other').toLowerCase();
  if (STATIC_TYPES.has(type)) return {allowed: true, semantics: 'static'};
  const declared = (target.origin === allowedOrigin && !AMBIGUOUS_PATH.test(target.pathname) && declaredReads.some(d => pathMatches(d.path, target.pathname)))
    || Boolean(isDeclaredRead(verb, target.href));
  if (declared) return {allowed: true, semantics: 'declared-read'};
  const action = mutatingActionIn(target);
  if (action && !(type === 'document' && sameDocument(target, startUrl))) return {allowed: false, reason: 'get-suspected-state-change', action, semantics: 'suspected-state-change'};
  if (type === 'document') return {allowed: true, semantics: 'navigation'};
  if (getPolicy === 'declared-only') return {allowed: false, reason: 'read-not-declared', semantics: 'undeclared-read'};
  return {allowed: true, semantics: 'unverified-read'};
}

const POLICY_PATH = /^\/[A-Za-z0-9._~!$&'()+,=:@%/-]*(\/\*)?$/;

/**
 * Optional `declaredReads` in a witness-write-allowlist.v1 file: same-origin GET paths the owner states
 * are reads, each with a reason. Files without it parse to []; readers that only know `entries` ignore it.
 */
export function parseDeclaredReads(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.declaredReads === undefined || value.declaredReads === null) return Object.freeze([]);
  if (!Array.isArray(value.declaredReads) || value.declaredReads.length > MAX_ALLOWLIST_ENTRIES) throw guardError('WRITE_ALLOWLIST_INVALID', 'declaredReads must be a list of at most ' + MAX_ALLOWLIST_ENTRIES + ' entries.');
  return Object.freeze(value.declaredReads.map((entry, index) => {
    const where = 'declaredReads entry ' + index;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw guardError('WRITE_ALLOWLIST_INVALID', where + ' must be an object.');
    if (entry.method !== 'GET') throw guardError('WRITE_ALLOWLIST_INVALID', where + ': only GET reads can be declared.');
    const path = String(entry.path || '');
    if (!POLICY_PATH.test(path) || path.includes('..') || (path.includes('*') && !path.endsWith('/*')) || AMBIGUOUS_PATH.test(path.replace(/\/\*$/, ''))) {
      throw guardError('WRITE_ALLOWLIST_INVALID', where + ': path must be an absolute path without ";", "//" or encoded separators, optionally ending in /*.');
    }
    if (typeof entry.reason !== 'string' || !entry.reason.trim()) throw guardError('WRITE_ALLOWLIST_INVALID', where + ': a reason is required.');
    return Object.freeze({method: 'GET', path, reason: entry.reason.trim().slice(0, 200)});
  }));
}
