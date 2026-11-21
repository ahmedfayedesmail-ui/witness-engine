import './support/isolated-home.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { evaluateRequest, installWriteGuard, isGraphqlQueryOnly, parseWriteAllowlist, readWriteAllowlist } from '../src/write-guard.js';

// HD-08 option B: while WITNESS drives a browser, non-GET/HEAD/OPTIONS requests are aborted
// unless an allowlist entry marks them as read-style POSTs on the authorized origin.
// Every browser test runs against local fixture servers only.

const ORIGIN = 'http://127.0.0.1:8080';
const ALLOWLIST = parseWriteAllowlist({
  schema: 'witness-write-allowlist.v1',
  entries: [
    {method: 'POST', path: '/api/search', reason: 'search reads only'},
    {method: 'POST', path: '/graphql', graphql: 'query-only', reason: 'GraphQL queries only'},
    {method: 'POST', path: '/reports/*', reason: 'report previews'}
  ]
});

test('allowlist parsing accepts only POST, absolute paths and a reason', () => {
  assert.deepEqual(parseWriteAllowlist(null), []);
  assert.equal(ALLOWLIST.length, 3);
  assert.equal(Object.isFrozen(ALLOWLIST), true);
  assert.equal(ALLOWLIST[1].graphql, 'query-only');
  // A parsed list can be parsed again (the scanner accepts either form).
  assert.equal(parseWriteAllowlist({schema: 'witness-write-allowlist.v1', entries: ALLOWLIST}).length, 3);
  const bad = [
    {},
    {schema: 'witness-write-allowlist.v1'},
    {schema: 'other', entries: []},
    {schema: 'witness-write-allowlist.v1', entries: [{method: 'DELETE', path: '/a', reason: 'x'}]},
    {schema: 'witness-write-allowlist.v1', entries: [{method: 'PUT', path: '/a', reason: 'x'}]},
    {schema: 'witness-write-allowlist.v1', entries: [{method: 'post', path: '/a', reason: 'x'}]},
    {schema: 'witness-write-allowlist.v1', entries: [{method: 'POST', path: 'api/search', reason: 'x'}]},
    {schema: 'witness-write-allowlist.v1', entries: [{method: 'POST', path: 'https://evil.test/api', reason: 'x'}]},
    {schema: 'witness-write-allowlist.v1', entries: [{method: 'POST', path: '/*', reason: 'x'}].map(e => ({...e, path: '*'}))},
    {schema: 'witness-write-allowlist.v1', entries: [{method: 'POST', path: '/a/*/b', reason: 'x'}]},
    {schema: 'witness-write-allowlist.v1', entries: [{method: 'POST', path: '/a/../admin', reason: 'x'}]},
    {schema: 'witness-write-allowlist.v1', entries: [{method: 'POST', path: '/a', reason: ''}]},
    {schema: 'witness-write-allowlist.v1', entries: [{method: 'POST', path: '/a', reason: 'x', graphql: 'any'}]},
    {schema: 'witness-write-allowlist.v1', entries: Array.from({length: 101}, () => ({method: 'POST', path: '/a', reason: 'x'}))}
  ];
  for (const value of bad) assert.throws(() => parseWriteAllowlist(value), error => error.code === 'WRITE_ALLOWLIST_INVALID', JSON.stringify(value).slice(0, 80));
});

test('allowlist files are read and validated', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-allowlist-'));
  try {
    const file = path.join(dir, 'allowlist.json');
    await fs.writeFile(file, JSON.stringify({schema: 'witness-write-allowlist.v1', entries: [{method: 'POST', path: '/api/search', reason: 'search'}]}));
    assert.equal((await readWriteAllowlist(file))[0].path, '/api/search');
    assert.deepEqual(await readWriteAllowlist(null), []);
    await fs.writeFile(file, JSON.stringify({schema: 'witness-write-allowlist.v1', entries: [{method: 'PATCH', path: '/a', reason: 'x'}]}));
    await assert.rejects(readWriteAllowlist(file), error => error.code === 'WRITE_ALLOWLIST_INVALID');
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('request decisions: safe methods pass, writes need an allowlisted same-origin POST', () => {
  const policy = {allowedOrigin: ORIGIN, allowlist: ALLOWLIST};
  const decide = (method, url, postData = null, contentType = 'application/json') => evaluateRequest({method, url, postData, contentType}, policy);
  for (const method of ['GET', 'HEAD', 'OPTIONS', 'get']) assert.deepEqual(decide(method, 'https://elsewhere.test/x'), {allowed: true, reason: 'safe-method'});
  assert.equal(decide('POST', ORIGIN + '/api/search', '{"q":"x"}').reason, 'allowlisted-read-post');
  assert.equal(decide('POST', ORIGIN + '/api/search?page=2').allowed, true);
  assert.equal(decide('POST', ORIGIN + '/reports/weekly').allowed, true);
  assert.equal(decide('POST', ORIGIN + '/reports/').reason, 'write-not-allowlisted');
  assert.equal(decide('POST', ORIGIN + '/api/search/delete').reason, 'write-not-allowlisted');
  assert.equal(decide('POST', ORIGIN + '/api/orders').reason, 'write-not-allowlisted');
  for (const method of ['PUT', 'PATCH', 'DELETE', 'PROPFIND']) assert.equal(decide(method, ORIGIN + '/api/search').reason, 'write-method', method);
  assert.equal(decide('POST', 'http://127.0.0.1:9090/api/search').reason, 'write-to-other-origin');
  assert.equal(decide('POST', 'https://127.0.0.1:8080/api/search').reason, 'write-to-other-origin');
  assert.equal(decide('POST', 'not a url').reason, 'unparsable-url');
  assert.equal(decide('POST', ORIGIN + '/graphql', '{"query":"{ items { id } }"}').allowed, true);
  assert.equal(decide('POST', ORIGIN + '/graphql', '{"query":"mutation { deleteItem(id: 1) }"}').reason, 'graphql-not-query-only');
  // With no allowlist every write is blocked.
  assert.equal(evaluateRequest({method: 'POST', url: ORIGIN + '/api/search'}, {allowedOrigin: ORIGIN}).reason, 'write-not-allowlisted');
});

test('GraphQL bodies pass only when every operation is a visible query', () => {
  const ok = [
    '{"query":"{ items { id } }"}',
    '{"query":"query Items { items(filter: \\"mutation\\") { id } }"}',
    '{"query":"# mutation in a comment\\nquery { a }"}',
    '[{"query":"{ a }"},{"query":"query B { b }"}]'
  ];
  for (const body of ok) assert.equal(isGraphqlQueryOnly(body, 'application/json'), true, body);
  assert.equal(isGraphqlQueryOnly('{ items { id } }', 'application/graphql'), true);
  const blocked = [
    '{"query":"mutation { deleteItem(id: 1) }"}',
    '{"query":"subscription { feed }"}',
    '{"query":"query A { a } mutation B { b }"}',
    '[{"query":"{ a }"},{"query":"mutation { b }"}]',
    '{"extensions":{"persistedQuery":{"sha256Hash":"abc"}}}',
    '{"query":""}',
    '[]',
    'not json',
    '',
    '{"query":"{ a }' + ' '.repeat(70 * 1024) + '"}'
  ];
  for (const body of blocked) assert.equal(isGraphqlQueryOnly(body, 'application/json'), false, body.slice(0, 60));
  assert.equal(isGraphqlQueryOnly('mutation { b }', 'application/graphql'), false);
  assert.equal(isGraphqlQueryOnly(null), false);
});

test('installWriteGuard refuses runtimes without interception and fails closed on handler errors', async () => {
  await assert.rejects(installWriteGuard({}, {allowedOrigin: ORIGIN}), error => error.code === 'WRITE_GUARD_UNAVAILABLE');
  // Request interception alone is not enough: a runtime that cannot refuse WebSockets is refused.
  await assert.rejects(installWriteGuard({route: async () => {}}, {allowedOrigin: ORIGIN}), error => error.code === 'WRITE_GUARD_UNAVAILABLE' && /WebSocket/.test(error.message));
  let handler;
  const guard = await installWriteGuard({route: async (pattern, fn) => { assert.equal(pattern, '**/*'); handler = fn; }, installRealmGuard: async () => {}}, {allowedOrigin: ORIGIN, allowlist: ALLOWLIST});
  assert.equal(guard.coverage.protection, 'partial');
  assert.ok(guard.coverage.limitations.some(line => /GET, HEAD and OPTIONS/.test(line)));
  assert.ok(guard.coverage.limitations.some(line => /WebRTC/.test(line)));
  const calls = [];
  const route = (request) => ({request: () => request, continue: async () => calls.push('continue'), abort: async (code) => calls.push('abort:' + code)});
  await handler(route({method: () => 'GET', url: () => ORIGIN + '/', headers: () => ({}), postData: () => null}));
  await handler(route({method: () => 'POST', url: () => ORIGIN + '/api/orders', headers: () => ({}), postData: () => '{}'}));
  // A request whose accessors throw is blocked, not continued.
  await handler(route({method: () => 'POST', url: () => ORIGIN + '/api/search', headers: () => { throw new Error('boom'); }, postData: () => null}));
  assert.deepEqual(calls, ['continue', 'abort:blockedbyclient', 'abort:blockedbyclient']);
});

// --- Browser integration against local fixtures --------------------------------------------

const PAGE = `<!doctype html><title>Write guard fixture</title>
<form id="f" method="post" action="/api/form"><input name="a" value="1"></form>
<script>
async function attempt(label, run) {
  try { const r = await run(); return [label, r && typeof r.status === 'number' ? r.status : 'sent']; }
  catch (e) { return [label, 'blocked']; }
}
window.runAll = async (otherOrigin) => Object.fromEntries(await Promise.all([
  attempt('get', () => fetch('/api/items')),
  attempt('search', () => fetch('/api/search', {method: 'POST', headers: {'content-type': 'application/json'}, body: '{"q":"shoes"}'})),
  attempt('gqlQuery', () => fetch('/graphql', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({query: '{ items { id } }'})})),
  attempt('gqlMutation', () => fetch('/graphql', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({query: 'mutation { deleteItem(id: 1) }'})})),
  attempt('order', () => fetch('/api/orders', {method: 'POST', headers: {'content-type': 'application/json'}, body: '{"sku":"x"}'})),
  attempt('delete', () => fetch('/api/items/1', {method: 'DELETE'})),
  attempt('put', () => fetch('/api/items/1', {method: 'PUT', body: 'x'})),
  attempt('xhr', () => new Promise((resolve, reject) => { const x = new XMLHttpRequest(); x.open('POST', '/api/xhr-write'); x.onload = () => resolve({status: x.status}); x.onerror = reject; x.send('x'); })),
  attempt('crossOrigin', () => fetch(otherOrigin + '/api/search', {method: 'POST', mode: 'no-cors', headers: {'content-type': 'text/plain'}, body: 'x'})),
  attempt('beacon', async () => { navigator.sendBeacon('/api/track', 'event'); return null; })
]));
</script>`;

async function startServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return {server, origin: 'http://127.0.0.1:' + server.address().port};
}

async function startFixtures() {
  const hits = [];
  const record = (name) => (req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      hits.push({server: name, method: req.method, path: req.url, body});
      if (req.url === '/' || req.url === '/index.html') { res.writeHead(200, {'content-type': 'text/html'}); res.end(PAGE); return; }
      res.writeHead(200, {'content-type': 'application/json'}); res.end('{"ok":true}');
    });
  };
  const main = await startServer(record('main'));
  const other = await startServer(record('other'));
  return {hits, main, other, close: () => { main.server.close(); other.server.close(); }};
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function exerciseGuard(browser, fixtures, newContextOptions = {}) {
  const blocked = [];
  const allowed = [];
  const context = await browser.newContext(newContextOptions);
  const guard = await installWriteGuard(context, {allowedOrigin: fixtures.main.origin, allowlist: ALLOWLIST, onBlocked: r => blocked.push(r), onAllowed: r => allowed.push(r)});
  const page = await context.newPage();
  await guard.preparePage(page);
  await page.goto(fixtures.main.origin + '/');
  await sleep(300);
  const outcome = await page.evaluate((other) => window.runAll(other), fixtures.other.origin);
  await sleep(500);
  // A form submission is a top-level navigation POST.
  await page.evaluate(() => { document.getElementById('f').submit(); return true; }).catch(() => {});
  await sleep(800);
  await context.close();
  return {outcome, blocked, allowed};
}

function assertGuarded(fixtures, {outcome, blocked, allowed}) {
  const writes = fixtures.hits.filter(h => !['GET', 'HEAD', 'OPTIONS'].includes(h.method));
  const seen = writes.map(h => h.server + ' ' + h.method + ' ' + h.path).sort();
  // Only the allowlisted read-style POSTs reached a server.
  assert.deepEqual(seen, ['main POST /api/search', 'main POST /graphql']);
  assert.equal(writes.find(h => h.path === '/graphql').body.includes('mutation'), false);
  assert.ok(fixtures.hits.some(h => h.method === 'GET' && h.path === '/api/items'));
  assert.equal(outcome.get, 200);
  assert.equal(outcome.search, 200);
  assert.equal(outcome.gqlQuery, 200);
  for (const label of ['gqlMutation', 'order', 'delete', 'put', 'xhr', 'crossOrigin']) assert.equal(outcome[label], 'blocked', label);
  const reasons = Object.fromEntries(blocked.map(r => [r.method + ' ' + new URL(r.url).pathname + (new URL(r.url).origin === fixtures.main.origin ? '' : ' (other)'), r.reason]));
  assert.equal(reasons['POST /graphql'], 'graphql-not-query-only');
  assert.equal(reasons['POST /api/orders'], 'write-not-allowlisted');
  assert.equal(reasons['DELETE /api/items/1'], 'write-method');
  assert.equal(reasons['PUT /api/items/1'], 'write-method');
  assert.equal(reasons['POST /api/xhr-write'], 'write-not-allowlisted');
  assert.equal(reasons['POST /api/track'], 'write-not-allowlisted');
  assert.equal(reasons['POST /api/form'], 'write-not-allowlisted');
  assert.equal(reasons['POST /api/search (other)'], 'write-to-other-origin');
  assert.deepEqual(allowed.map(r => new URL(r.url).pathname).sort(), ['/api/search', '/graphql']);
}

async function launchPlaywright() {
  try {
    const playwright = await import('playwright');
    return await playwright.chromium.launch({headless: true});
  } catch {
    return null;
  }
}

test('Playwright: the guard blocks fetch, XHR, beacon, form, GraphQL-mutation and cross-origin writes', async (t) => {
  const browser = await launchPlaywright();
  if (!browser) { t.skip('Playwright Chromium is not installed'); return; }
  const fixtures = await startFixtures();
  try {
    assertGuarded(fixtures, await exerciseGuard(browser, fixtures, {serviceWorkers: 'block'}));
  } finally {
    await browser.close();
    fixtures.close();
  }
});

async function nativeChromiumPath() {
  const candidates = [process.env.WITNESS_CHROMIUM_PATH];
  try {
    const playwright = await import('playwright');
    candidates.push(playwright.chromium.executablePath());
  } catch {}
  for (const candidate of candidates.filter(Boolean)) {
    try { await fs.access(candidate); return candidate; } catch {}
  }
  return null;
}

test('native CDP runtime: the same writes are blocked through Fetch interception', async (t) => {
  const executablePath = await nativeChromiumPath();
  if (!executablePath) { t.skip('no Chromium executable for the native runtime'); return; }
  const { NativeChromiumRuntime } = await import('../src/browser-native.js');
  const runtime = await new NativeChromiumRuntime({executablePath, headless: true}).launch();
  const fixtures = await startFixtures();
  try {
    assertGuarded(fixtures, await exerciseGuard(runtime, fixtures));
  } finally {
    await runtime.close();
    fixtures.close();
  }
});

test('native CDP runtime: route() accepts only the guard pattern', async () => {
  const { NativeChromiumRuntime } = await import('../src/browser-native.js');
  const runtime = new NativeChromiumRuntime({executablePath: 'unused'});
  runtime.connection = {call: async () => ({browserContextId: 'ctx'})};
  const context = await runtime.newContext();
  await assert.rejects(context.route('**/api/*', () => {}), /supports only the \*\*\/\* pattern/);
});

// --- Scanner end to end --------------------------------------------------------------------

const SCAN_PAGE = `<!doctype html><title>Scan write fixture</title><h1>Catalog</h1>
<script>
fetch('/api/analytics', {method: 'POST', headers: {'content-type': 'application/json'}, body: '{"event":"view"}'}).catch(() => {});
fetch('/api/search', {method: 'POST', headers: {'content-type': 'application/json'}, body: '{"q":""}'}).catch(() => {});
</script>`;

test('scan: page-load writes are blocked, recorded as evidence and not reported as network failures', async (t) => {
  if (!(await launchPlaywright().then(async b => { if (b) await b.close(); return Boolean(b); }))) { t.skip('Playwright Chromium is not installed'); return; }
  process.env.WITNESS_UNLICENSED_DEV = '1';
  const { createLocalAuthorization } = await import('../src/authorization.js');
  const { createDevelopmentLicense } = await import('../src/dev-license.js');
  const { scanApplication } = await import('../src/scanner.js');
  const hits = [];
  const {server, origin} = await startServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      hits.push({method: req.method, path: req.url, body});
      if (req.url === '/') { res.writeHead(200, {'content-type': 'text/html'}); res.end(SCAN_PAGE); return; }
      if (req.url === '/robots.txt' || req.url === '/sitemap.xml') { res.writeHead(404); res.end(); return; }
      res.writeHead(200, {'content-type': 'application/json'}); res.end('{"ok":true}');
    });
  });
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-write-guard-scan-'));
  try {
    await promisify(execFile)('git', ['init', '-q'], {cwd: root});
    const repoUrl = 'https://github.com/example/write-guard-fixture';
    const dev = createDevelopmentLicense({repoUrl});
    const licenseFile = path.join(root, 'license.json');
    const keyFile = path.join(root, 'license.pem');
    await fs.writeFile(licenseFile, JSON.stringify(dev.license));
    await fs.writeFile(keyFile, dev.publicKeyPem);
    const grant = await createLocalAuthorization({url: origin, repo: root, ttlHours: 1});
    const output = path.join(root, 'run');
    const result = await scanApplication({
      url: origin, repo: root, authorization: grant, allowPrivate: true, output, personas: ['guest'], allowSafeActions: false,
      licenseFile, licensePublicKeyFile: keyFile, licenseRepoUrl: repoUrl,
      writeAllowlist: [{method: 'POST', path: '/api/search', reason: 'search reads only'}]
    });

    assert.equal(hits.some(h => h.method === 'POST' && h.path === '/api/analytics'), false, 'blocked write reached the server');
    assert.ok(hits.some(h => h.method === 'POST' && h.path === '/api/search'), 'allowlisted read POST did not reach the server');
    assert.equal(result.writeGuard.mode, 'enforce');
    assert.equal(result.writeGuard.installed, true);
    assert.equal(result.writeGuard.allowedOrigin, origin);
    assert.ok(result.writeGuard.blockedWrites >= 1);
    assert.ok(result.writeGuard.allowedReadPosts >= 1);
    assert.ok(result.writeGuard.samples.some(s => s.method === 'POST' && s.url.endsWith('/api/analytics') && s.reason === 'write-not-allowlisted'));
    assert.deepEqual(result.writeGuard.allowlist.map(e => e.path), ['/api/search']);
    const findingText = JSON.stringify(result.findings);
    assert.doesNotMatch(findingText, /api\/analytics/, 'a guard-blocked write was reported as a finding');
    const evidence = (await fs.readFile(path.join(output, 'evidence.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    const entry = evidence.find(e => (e.type || e.event) === 'network.writes-blocked');
    assert.ok(entry, 'no network.writes-blocked evidence entry');
    assert.match(JSON.stringify(entry), /api\/analytics/);
  } finally {
    server.close();
    delete process.env.WITNESS_UNLICENSED_DEV;
    await fs.rm(root, {recursive: true, force: true});
  }
});

test('HD-11: Chromium sandbox is on where it was verified and can be set explicitly', async () => {
  const { chromiumSandboxEnabled } = await import('../src/browser-native.js');
  assert.equal(chromiumSandboxEnabled({}, 'win32'), true);
  // Linux and macOS keep the previous behaviour unless the operator opts in.
  assert.equal(chromiumSandboxEnabled({}, 'linux'), false);
  assert.equal(chromiumSandboxEnabled({}, 'darwin'), false);
  assert.equal(chromiumSandboxEnabled({ WITNESS_CHROMIUM_SANDBOX: '1' }, 'linux'), true);
  assert.equal(chromiumSandboxEnabled({ WITNESS_CHROMIUM_SANDBOX: '0' }, 'win32'), false);
});
