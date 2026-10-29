import './support/isolated-home.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { evaluateRequest, graphqlBodyDecision, graphqlSignificantText, hasDuplicateJsonKeys, installWriteGuard, isGraphqlQueryOnly, parseWriteAllowlist } from '../src/write-guard.js';
import { buildReport } from '../src/report.js';

// HD-08 review: negative cases for the allowlist, GraphQL and redirects, and WebSocket refusal
// in every realm the runtimes reach. Browser tests use local fixture servers only.

const ORIGIN = 'http://127.0.0.1:8080';
const ALLOWLIST = parseWriteAllowlist({
  schema: 'witness-write-allowlist.v1',
  entries: [
    {method: 'POST', path: '/api/search', reason: 'search reads only'},
    {method: 'POST', path: '/graphql', graphql: 'query-only', reason: 'GraphQL queries only'},
    {method: 'POST', path: '/reports/*', reason: 'report previews'}
  ]
});
const decide = (request) => evaluateRequest({method: 'POST', contentType: 'application/json', ...request}, {allowedOrigin: ORIGIN, allowlist: ALLOWLIST});
const gql = (body) => graphqlBodyDecision(typeof body === 'string' ? body : JSON.stringify(body), 'application/json');

test('GraphQL: a "#" inside a string cannot hide a mutation on the same line', () => {
  // Before the lexer fix, everything after "#" was treated as a comment.
  assert.equal(gql({query: 'query { a(x: "#") } mutation { deleteAll }'}), 'graphql-not-query-only');
  assert.equal(gql({query: 'query { a(x: "\\"#") } mutation { deleteAll }'}), 'graphql-not-query-only');
  assert.equal(gql({query: '{ a(x: """ # """) } mutation { b }'}), 'graphql-not-query-only');
  assert.equal(gql({query: '{ a(x: """ \\""" mutation """) }'}), null);
  assert.equal(gql({query: '# mutation\n{ a }'}), null);
  assert.equal(gql({query: '{ a(x: "unterminated }'}), 'graphql-unparsable');
  assert.equal(gql({query: '{ a(x: """never closed }'}), 'graphql-unparsable');
  assert.equal(graphqlSignificantText('{ a(x: "mutation") }').includes('mutation'), false);
});

test('GraphQL: persisted queries, duplicate keys, unknown fields and malformed bodies are refused', () => {
  assert.equal(gql({query: '{ a }', extensions: {persistedQuery: {version: 1, sha256Hash: 'abc'}}}), 'graphql-persisted-query');
  assert.equal(gql({extensions: {persistedQuery: {version: 1, sha256Hash: 'abc'}}}), 'graphql-persisted-query');
  for (const field of ['id', 'documentId', 'doc_id', 'queryId', 'hash', 'sha256Hash']) {
    assert.equal(gql({query: '{ a }', [field]: 'stored-1'}), 'graphql-persisted-query', field);
  }
  assert.equal(gql({query: '{ a }', mutation: 'x'}), 'graphql-unexpected-field');
  assert.equal(gql({query: '{ a }', extensions: {tracing: true}}), null);
  // JSON.parse keeps the last "query"; a server may run the first.
  const duplicate = '{"query":"mutation { deleteAll }","query":"{ a }"}';
  assert.equal(JSON.parse(duplicate).query, '{ a }');
  assert.equal(gql(duplicate), 'graphql-duplicate-keys');
  assert.equal(gql('{"query":"{ a }","\\u0071uery":"mutation { b }"}'), 'graphql-duplicate-keys');
  assert.equal(gql('[{"query":"{ a }"},{"query":"{ b }","query":"mutation { c }"}]'), 'graphql-duplicate-keys');
  assert.equal(hasDuplicateJsonKeys('{"a":{"q":1},"b":{"q":2}}'), false);
  for (const body of ['null', '1', '"query"', '[[{"query":"{ a }"}]]', '[null]', '{"query":["{ a }"]}', '{"query":{"text":"{ a }"}}', '{"query":"{ a }"', '{"query":"   "}']) {
    assert.notEqual(gql(body), null, body);
  }
  assert.equal(gql({query: '{ a }' + ' '.repeat(70 * 1024)}), 'graphql-body-too-large');
  assert.equal(graphqlBodyDecision('mutation { a }', 'application/graphql; charset=utf-8'), 'graphql-not-query-only');
  assert.equal(isGraphqlQueryOnly('{ a }', 'application/graphql'), true);
  // Multipart (GraphQL file uploads) and form bodies are not inspected, so they are refused.
  assert.equal(graphqlBodyDecision('--x\r\nContent-Disposition: form-data; name="operations"\r\n\r\n{"query":"{ a }"}\r\n--x--', 'multipart/form-data; boundary=x'), 'graphql-not-query-only');
  assert.equal(graphqlBodyDecision('query=%7B+a+%7D', 'application/x-www-form-urlencoded'), 'graphql-not-query-only');
});

test('GraphQL mutations sent with GET are blocked on any origin; searches are not', () => {
  const get = (url) => evaluateRequest({method: 'GET', url}, {allowedOrigin: ORIGIN, allowlist: ALLOWLIST});
  assert.equal(get(ORIGIN + '/graphql?query=' + encodeURIComponent('mutation { deleteAll }')).reason, 'graphql-write-over-get');
  assert.equal(get('https://api.other.test/graphql?query=' + encodeURIComponent('subscription S { feed }')).reason, 'graphql-write-over-get');
  assert.equal(get(ORIGIN + '/graphql?query=' + encodeURIComponent('{ a }') + '&query=' + encodeURIComponent('mutation { b }')).reason, 'graphql-write-over-get');
  assert.equal(get(ORIGIN + '/graphql?query=' + encodeURIComponent('{ a(x: "mutation {") }')).reason, 'safe-method');
  assert.equal(get(ORIGIN + '/search?query=mutation+testing').reason, 'safe-method');
  assert.equal(get(ORIGIN + '/search?query=mutation%20(gene)').reason, 'safe-method');
});

test('method overrides on an allowlisted POST are refused', () => {
  assert.equal(decide({url: ORIGIN + '/api/search', postData: '{"q":"x"}'}).allowed, true);
  for (const name of ['X-HTTP-Method-Override', 'x-http-method', 'X-Method-Override']) {
    assert.equal(decide({url: ORIGIN + '/api/search', postData: '{}', headers: {[name]: 'DELETE'}}).reason, 'method-override', name);
  }
  assert.equal(decide({url: ORIGIN + '/api/search?_method=DELETE', postData: '{}'}).reason, 'method-override');
  assert.equal(decide({url: ORIGIN + '/api/search?_METHOD=put', postData: '{}'}).reason, 'method-override');
  for (const body of ['_method=DELETE&q=x', 'q=x&_method=delete', '{"_method":"DELETE"}', '--b\r\nContent-Disposition: form-data; name="_method"\r\n\r\nDELETE\r\n--b--', '%5Fmethod=DELETE']) {
    assert.equal(decide({url: ORIGIN + '/api/search', postData: body, contentType: 'application/x-www-form-urlencoded'}).reason, 'method-override', body);
  }
  assert.equal(decide({url: ORIGIN + '/api/search', postData: '{"payment_method":"card","my_method":"x"}'}).allowed, true);
});

test('ambiguous paths, non-http schemes, uninspectable and oversized bodies are refused', () => {
  for (const url of [ORIGIN + '/reports/..;/admin', ORIGIN + '/reports/x;jsessionid=1', ORIGIN + '/reports//admin', ORIGIN + '/reports/%2e%2e%2fadmin', ORIGIN + '/reports/a%2Fb', ORIGIN + '/reports/a%5Cb', ORIGIN + '/api/search;x']) {
    assert.equal(decide({url, postData: '{}'}).reason, 'ambiguous-path', url);
  }
  // The URL parser resolves dot segments first: these leave the allowlisted prefix.
  assert.equal(decide({url: ORIGIN + '/reports/%2e%2e/admin', postData: '{}'}).reason, 'write-not-allowlisted');
  assert.equal(decide({url: ORIGIN + '/reports/../admin', postData: '{}'}).reason, 'write-not-allowlisted');
  assert.equal(decide({url: ORIGIN + '/reports\\..\\admin', postData: '{}'}).reason, 'write-not-allowlisted');
  assert.equal(decide({url: ORIGIN + '/API/SEARCH', postData: '{}'}).reason, 'write-not-allowlisted');
  assert.equal(decide({url: 'blob:' + ORIGIN + '/0b6c', postData: '{}'}).reason, 'write-non-http-scheme');
  assert.equal(decide({url: 'data:text/plain,x', postData: '{}'}).reason, 'write-non-http-scheme');
  assert.equal(decide({url: ORIGIN + '/api/search', bodyUnavailable: true}).reason, 'body-not-inspectable');
  assert.equal(decide({url: ORIGIN + '/api/search', postData: 'x'.repeat(1024 * 1024 + 1)}).reason, 'body-too-large');
  // Not-allowlisted writes stay "not allowlisted" even when their body is unavailable.
  assert.equal(decide({url: ORIGIN + '/api/orders', bodyUnavailable: true}).reason, 'write-not-allowlisted');
  for (const path of ['/a;b', '/a//b', '/a%2fb', '/a%5Cb', '/a%2e%2e/b', '/a\\b']) {
    assert.throws(() => parseWriteAllowlist({schema: 'witness-write-allowlist.v1', entries: [{method: 'POST', path, reason: 'x'}]}), error => error.code === 'WRITE_ALLOWLIST_INVALID', path);
  }
});

test('cross-origin writes are refused for every origin variation', () => {
  for (const url of ['http://localhost:8080/api/search', 'https://127.0.0.1:8080/api/search', 'http://127.0.0.1:8081/api/search', 'http://localhost.:8080/api/search', 'http://[::1]:8080/api/search', 'http://127.0.0.1:8080.evil.test/api/search']) {
    const decision = decide({url, postData: '{}'});
    assert.equal(decision.allowed, false, url);
    assert.ok(['write-to-other-origin', 'unparsable-url'].includes(decision.reason), url + ' ' + decision.reason);
  }
  // The URL parser drops a trailing dot after an IPv4 address, so this is the same origin.
  assert.equal(new URL('http://127.0.0.1.:8080/').origin, ORIGIN);
  // Userinfo does not change the origin; the request still has to match the allowlist.
  assert.equal(decide({url: 'http://user:pass@127.0.0.1:8080/api/orders', postData: '{}'}).reason, 'write-not-allowlisted');
});

test('Playwright route: method-preserving redirects of allowlisted POSTs are not followed', async () => {
  let handler;
  await installWriteGuard({route: async (_p, fn) => { handler = fn; }, installRealmGuard: async () => {}}, {allowedOrigin: ORIGIN, allowlist: ALLOWLIST, onBlocked: r => blocked.push(r), onAllowed: r => allowed.push(r)});
  const blocked = [];
  const allowed = [];
  const run = async (status, location, fetchError = null) => {
    const calls = [];
    const request = {method: () => 'POST', url: () => ORIGIN + '/api/search', headers: () => ({'content-type': 'application/json'}), postData: () => '{"q":"x"}', resourceType: () => 'fetch'};
    await handler({
      request: () => request,
      continue: async () => calls.push('continue'),
      abort: async (code) => calls.push('abort:' + code),
      fetch: async (options) => { calls.push('fetch:' + options.maxRedirects); if (fetchError) throw fetchError; return {status: () => status, headers: () => ({location})}; },
      fulfill: async () => calls.push('fulfill')
    });
    return calls;
  };
  assert.deepEqual(await run(307, '/api/orders'), ['fetch:0', 'abort:blockedbyclient']);
  assert.deepEqual(await run(308, 'http://localhost:9999/api/write'), ['fetch:0', 'abort:blockedbyclient']);
  assert.deepEqual(await run(303, '/api/result'), ['fetch:0', 'fulfill']);
  assert.deepEqual(await run(200, undefined), ['fetch:0', 'fulfill']);
  assert.deepEqual(await run(0, undefined, new Error('ECONNREFUSED')), ['fetch:0', 'abort:failed']);
  assert.deepEqual(blocked.map(r => [r.reason, r.redirectTo]), [['write-redirect', ORIGIN + '/api/orders'], ['write-redirect', 'http://localhost:9999/api/write']]);
  // The allowlisted POST itself was sent each time.
  assert.equal(allowed.length, 5);
});

test('the scan report states that write protection is partial', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-guard-report-'));
  try {
    const base = {schema: 'witness-scan.v5', runId: 'guard-report', mode: 'full', startUrl: 'http://127.0.0.1:8080', personas: ['guest'], authorization: {authorized: true}, summary: {}, findings: [], businessTruth: [], graph: {nodes: [], edges: []}, contracts: []};
    const html = await buildReport({...base, writeGuard: {installed: true, protection: 'partial', blockedWrites: 3, blockedSockets: 2, allowedReadPosts: 1}}, dir);
    assert.match(html, /Network write guard<\/strong><span>Partial protection: 3 HTTP writes and 2 WebSocket and 0 WebRTC\/WebTransport connections refused/);
    assert.match(html, /GET requests are not blocked/);
    assert.doesNotMatch(html, /all writes (are )?blocked|write-free|no writes/i);
    assert.match(await buildReport(base, dir), /Network write guard<\/strong><span>Not active for this run\./);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

// --- Browser fixtures: WebSockets in every realm, redirects, cross-site frames, popups -------

const SOCKET_PAGE = `<!doctype html><title>socket fixture</title><body><script>
const wsTry=(W,url)=>new Promise(r=>{try{const ws=new W(url);ws.onopen=()=>{ws.send('delete-all');setTimeout(()=>r('open'),200)};ws.onerror=()=>r('error');ws.onclose=e=>r('close:'+e.code);}catch(e){r('throw:'+e.name)}setTimeout(()=>r('timeout'),3000);});
const ws=(p)=>location.origin.replace('http','ws')+p;
const wk=(src,opts)=>new Promise(r=>{try{const w=new Worker(src,opts);w.onmessage=e=>r(e.data);w.onerror=()=>r('worker-error');}catch(e){r('throw:'+e.name)}setTimeout(()=>r('timeout'),3000);});
window.checks={
  page:()=>wsTry(WebSocket,ws('/ws/page')),
  blankFrame:()=>{const f=document.createElement('iframe');document.body.appendChild(f);return wsTry(f.contentWindow.WebSocket,ws('/ws/blank-frame'));},
  stream:async()=>{if(!('WebSocketStream' in window))return 'absent';try{const s=new WebSocketStream(ws('/ws/stream'));await s.opened;return 'open';}catch(e){return 'error:'+e.name}},
  worker:()=>wk('/worker.js?p=/ws/worker'),
  moduleWorker:()=>wk('/module-worker.js',{type:'module'}),
  nestedWorker:()=>wk('/nest-worker.js'),
  blobWorker:()=>wk(URL.createObjectURL(new Blob(['const s=new WebSocket('+JSON.stringify(ws('/ws/blob-worker'))+');s.onopen=()=>{s.send(1);postMessage("open")};s.onerror=()=>postMessage("error");'],{type:'text/javascript'}))),
  sharedWorker:()=>new Promise(r=>{try{const s=new SharedWorker('/shared.js');s.port.onmessage=e=>r(e.data);s.port.start();}catch(e){r('throw:'+e.name)}setTimeout(()=>r('timeout'),3000);}),
};
window.realtime={
  rtc:()=>{try{const pc=new RTCPeerConnection();pc.createDataChannel('x');return 'open';}catch(e){return 'throw:'+e.name}},
  blankFrameRtc:()=>{const f=document.createElement('iframe');document.body.appendChild(f);try{new f.contentWindow.RTCPeerConnection();return 'open';}catch(e){return 'throw:'+e.name}},
  transport:async()=>{if(!('WebTransport' in window))return 'absent';try{const t=new WebTransport('https://'+location.host+'/wt');await t.ready;return 'open';}catch(e){return 'error:'+e.name}}
};
window.post=(p,type)=>fetch(p,{method:'POST',headers:{'content-type':type||'application/json'},body:'{"q":"x"}'}).then(r=>r.status+' '+new URL(r.url).pathname).catch(()=>'blocked');
window.frame=(src)=>new Promise(r=>{const f=document.createElement('iframe');f.src=src;f.onload=()=>setTimeout(()=>r('loaded'),900);document.body.appendChild(f);});
window.popup=()=>{const w=window.open('/popup','_blank');return w?'opened':'popup-blocked';};
</script></body>`;
const workerScript = (p) => `try{const s=new WebSocket(location.origin.replace('http','ws')+'${p}');s.onopen=()=>{s.send('worker write');setTimeout(()=>postMessage('open'),200)};s.onerror=()=>postMessage('error');s.onclose=e=>postMessage('close:'+e.code);}catch(e){postMessage('throw:'+e.name)}`;

async function startSocketFixtures() {
  const hits = [];
  let otherPort;
  const handler = (name) => (req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      hits.push({server: name, method: req.method, path: req.url});
      const u = new URL(req.url, 'http://x');
      const send = (type, text, status = 200, headers = {}) => { res.writeHead(status, {'content-type': type, ...headers}); res.end(text); };
      if (u.pathname === '/') return send('text/html', SOCKET_PAGE);
      if (u.pathname === '/worker.js') return send('text/javascript', workerScript(u.searchParams.get('p') || '/ws/worker'));
      if (u.pathname === '/module-worker.js') return send('text/javascript', 'import "/module-dep.js";' + workerScript('/ws/module-worker'));
      if (u.pathname === '/module-dep.js') return send('text/javascript', "new WebSocket(location.origin.replace('http','ws')+'/ws/module-dep');");
      if (u.pathname === '/nest-worker.js') return send('text/javascript', "try{const w=new Worker('/worker.js?p=/ws/nested-worker');w.onmessage=e=>postMessage(e.data);}catch(e){postMessage('throw:'+e.name)}");
      if (u.pathname === '/shared.js') return send('text/javascript', "onconnect=e=>{const port=e.ports[0];try{const s=new WebSocket(location.origin.replace('http','ws')+'/ws/shared-worker');s.onopen=()=>port.postMessage('open');s.onerror=()=>port.postMessage('error');}catch(err){port.postMessage('throw')}};");
      if (u.pathname === '/popup') return send('text/html', "<script>new WebSocket(location.origin.replace('http','ws')+'/ws/popup');fetch('/api/popup-write',{method:'POST',body:'x'}).catch(()=>{});</script>");
      if (u.pathname === '/frame') return send('text/html', `<script>new WebSocket(location.origin.replace('http','ws')+'/ws/oopif');fetch('/api/frame-own-write',{method:'POST',body:'x'}).catch(()=>{});try{new Worker('/worker.js?p=/ws/oopif-worker')}catch(e){}</script>`);
      if (u.pathname === '/api/r/same') return send('text/plain', '', 307, {location: '/api/after-307'});
      if (u.pathname === '/api/r/cross') return send('text/plain', '', 308, {location: `http://localhost:${otherPort}/api/after-308`});
      if (u.pathname === '/api/r/see-other') return send('text/plain', '', 303, {location: '/api/after-303'});
      send('application/json', '{"ok":true}', 200, {'access-control-allow-origin': '*'});
    });
  };
  const upgrade = (name) => (req, socket) => {
    hits.push({server: name, method: 'WS-UPGRADE', path: req.url});
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    socket.on('error', () => {});
  };
  const listen = async (name) => {
    const server = http.createServer(handler(name));
    server.on('upgrade', upgrade(name));
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    return server;
  };
  const main = await listen('main');
  const other = await listen('other');
  otherPort = other.address().port;
  return {hits, origin: 'http://127.0.0.1:' + main.address().port, framePage: `http://localhost:${otherPort}/frame`, close: () => { main.close(); other.close(); }};
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const REDIRECT_ALLOWLIST = parseWriteAllowlist({schema: 'witness-write-allowlist.v1', entries: [{method: 'POST', path: '/api/r/*', reason: 'redirect fixture'}]});

async function exerciseSockets(context, fixtures, evaluate) {
  const blocked = [];
  const guard = await installWriteGuard(context, {allowedOrigin: fixtures.origin, allowlist: REDIRECT_ALLOWLIST, onBlocked: r => blocked.push(r)});
  const page = await context.newPage();
  await guard.preparePage(page);
  await page.goto(fixtures.origin + '/');
  await sleep(500);
  const outcome = {};
  for (const name of ['page', 'blankFrame', 'stream', 'worker', 'moduleWorker', 'nestedWorker', 'blobWorker', 'sharedWorker']) outcome[name] = await evaluate(page, `window.checks.${name}()`);
  for (const name of ['rtc', 'blankFrameRtc', 'transport']) outcome[name] = await evaluate(page, `window.realtime.${name}()`);
  outcome.r307 = await evaluate(page, "window.post('/api/r/same')");
  outcome.r308 = await evaluate(page, "window.post('/api/r/cross','text/plain')");
  outcome.r303 = await evaluate(page, "window.post('/api/r/see-other')");
  outcome.frame = await evaluate(page, `window.frame(${JSON.stringify(fixtures.framePage)})`);
  outcome.popup = await evaluate(page, 'window.popup()');
  await sleep(1500);
  return {guard, outcome, blocked};
}

function assertSocketsAndRedirectsGuarded(fixtures, {guard, outcome, blocked}) {
  const upgrades = fixtures.hits.filter(h => h.method === 'WS-UPGRADE').map(h => h.server + ' ' + h.path);
  assert.deepEqual(upgrades, [], 'a WebSocket handshake reached a server');
  for (const name of ['page', 'blankFrame', 'worker', 'moduleWorker', 'nestedWorker', 'blobWorker', 'sharedWorker']) {
    assert.notEqual(outcome[name], 'open', name + ' opened a socket');
  }
  assert.notEqual(outcome.stream, 'open');
  assert.ok(blocked.some(r => r.channel === 'websocket' && r.reason === 'websocket-refused'), 'no refused socket was recorded');
  // WebRTC and WebTransport are refused before page scripts can create them, in same-origin frames too.
  assert.equal(outcome.rtc, 'throw:NotSupportedError');
  assert.equal(outcome.blankFrameRtc, 'throw:NotSupportedError');
  assert.ok(['absent', 'error:NetworkError'].includes(outcome.transport), 'WebTransport: ' + outcome.transport);
  assert.ok(blocked.some(r => r.channel === 'realtime' && r.reason === 'webrtc-refused'), 'no refused WebRTC connection was recorded');
  if (outcome.transport !== 'absent') assert.ok(blocked.some(r => r.reason === 'webtransport-refused'), 'no refused WebTransport session was recorded');
  assert.equal(guard.coverage.webRtc, 'refused-before-page-scripts');
  assert.equal(guard.coverage.webTransport, 'refused-before-page-scripts');
  const writes = fixtures.hits.filter(h => !['GET', 'HEAD', 'OPTIONS', 'WS-UPGRADE'].includes(h.method)).map(h => h.server + ' ' + h.method + ' ' + new URL(h.path, 'http://x').pathname).sort();
  // The allowlisted POSTs were sent; no redirect hop, frame or popup write reached a server.
  assert.deepEqual(writes, ['main POST /api/r/cross', 'main POST /api/r/same', 'main POST /api/r/see-other']);
  assert.equal(outcome.r307, 'blocked');
  assert.equal(outcome.r308, 'blocked');
  assert.ok(fixtures.hits.some(h => h.method === 'GET' && h.path === '/api/after-303'), 'the 303 was not followed as GET');
  assert.equal(outcome.frame, 'loaded');
  assert.equal(guard.coverage.protection, 'partial');
  assert.equal(guard.coverage.webSockets, 'refused-before-page-scripts');
}

async function playwrightAvailable() {
  try {
    const playwright = await import('playwright');
    const browser = await playwright.chromium.launch({headless: true});
    return {playwright, browser};
  } catch {
    return null;
  }
}

test('Playwright: WebSockets are refused in every realm, redirect hops and unguardable workers are blocked', async (t) => {
  const launched = await playwrightAvailable();
  if (!launched) { t.skip('Playwright Chromium is not installed'); return; }
  const fixtures = await startSocketFixtures();
  try {
    const context = await launched.browser.newContext({serviceWorkers: 'block'});
    const result = await exerciseSockets(context, fixtures, (page, expr) => page.evaluate(expr));
    assertSocketsAndRedirectsGuarded(fixtures, result);
    // Playwright cannot run the guard in a worker before the worker's own script, so no worker
    // starts: every kind is refused in the page realm, deterministically.
    for (const name of ['worker', 'moduleWorker', 'nestedWorker', 'blobWorker', 'sharedWorker']) {
      assert.equal(result.outcome[name], 'throw:SecurityError', name);
    }
    assert.equal(result.guard.coverage.unguardableWorkers, 'refused');
    assert.ok(result.blocked.some(r => r.reason === 'worker-unguardable'));
    assert.ok(result.guard.coverage.limitations.some(line => /Playwright runtime/.test(line)));
    assert.ok(result.blocked.some(r => r.reason === 'write-redirect'));
  } finally {
    await launched.browser.close();
    fixtures.close();
  }
});

test('native CDP runtime: WebSockets are refused in every realm and redirect hops are paused again', async (t) => {
  const launched = await playwrightAvailable();
  if (!launched) { t.skip('no Chromium executable for the native runtime'); return; }
  const executablePath = launched.playwright.chromium.executablePath();
  await launched.browser.close();
  const { NativeChromiumRuntime } = await import('../src/browser-native.js');
  const runtime = await new NativeChromiumRuntime({executablePath, headless: true}).launch();
  const fixtures = await startSocketFixtures();
  try {
    const context = await runtime.newContext();
    // Popups need a user gesture, which Runtime.evaluate gives only when asked.
    const evaluate = async (page, expr) => (await runtime.connection.call('Runtime.evaluate', {expression: expr, awaitPromise: true, returnByValue: true, userGesture: true}, page.sessionId)).result?.value;
    const result = await exerciseSockets(context, fixtures, evaluate);
    assertSocketsAndRedirectsGuarded(fixtures, result);
    assert.equal(result.outcome.popup, 'opened');
    // Nested and shared workers run guarded here instead of being refused.
    assert.equal(result.outcome.nestedWorker, 'error');
    assert.equal(result.outcome.sharedWorker, 'error');
    assert.equal(result.guard.coverage.unguardableWorkers, 'none');
    const blockedHttp = result.blocked.filter(r => r.channel === 'http').map(r => r.method + ' ' + new URL(r.url).pathname + ' ' + r.reason);
    for (const expected of ['POST /api/after-307 write-not-allowlisted', 'POST /api/after-308 write-to-other-origin', 'POST /api/frame-own-write write-to-other-origin', 'POST /api/popup-write write-not-allowlisted']) {
      assert.ok(blockedHttp.includes(expected), expected + ' not in ' + JSON.stringify(blockedHttp));
    }
  } finally {
    await runtime.close();
    fixtures.close();
  }
});

test('native CDP runtime: one write guard per browser', async () => {
  const { NativeChromiumRuntime } = await import('../src/browser-native.js');
  const runtime = new NativeChromiumRuntime({executablePath: 'unused'});
  runtime.connection = {call: async () => ({browserContextId: 'ctx'}), on: () => () => {}};
  const first = await runtime.newContext();
  await first.route('**/*', () => {});
  const second = await runtime.newContext();
  await assert.rejects(second.route('**/*', () => {}), /already installed/);
});
