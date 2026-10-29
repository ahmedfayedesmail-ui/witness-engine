// Cross-application scenarios for the investigation engine. Each one is a small local application with a
// different shape (RPC backend on another origin, same-origin form writes, workers, business-truth checks,
// exploration traps). Expected verdicts were written into this file before the scenarios were first run,
// and the same file runs against any WITNESS source tree, so before/after results are comparable.
// These are synthetic, self-authored scenarios: evidence about mechanisms, not external validation.
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { scoreAgainstTruth } from './oracle-score.mjs';

export const page = (title, body, script = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}<script>${script}</script></body></html>`;
const CORS = {'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type, apikey, authorization, prefer, content-profile, accept-profile'};
export const send = (res, status, value, type = 'application/json') => { res.writeHead(status, {'content-type': type, ...CORS}); res.end(type === 'application/json' ? JSON.stringify(value) : value); };
const readBody = (req) => new Promise(resolve => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => resolve(b)); });
export const isWrite = (method) => !['GET', 'HEAD', 'OPTIONS'].includes(method);
const steps = (result) => result.pages.flatMap(p => (p.transitions || []).filter(t => t.type !== 'reentry-probe'));
export const findings = (result, code) => result.findings.filter(f => f.code === code);
export const isConfirmed = (f) => ['confirmed', 'reproduced'].includes(f.confidence);
export const limitationReasons = (result) => (result.investigation?.coverageLimitations || []).map(l => l.reason);
const readOnlyPolicy = (api, functions, tables) => ({schema: 'witness-write-allowlist.v1', entries: [], readOnlyBackends: [{adapter: 'postgrest-rpc', origin: api, basePath: '/rest/v1', functions, ...(tables ? {tables} : {}), reason: 'scenario: declared read functions'}]});
// A business-truth check that reads the backend directly (cross-origin, explicitly allowed).
const backendCheck = (api, id, apiSpec, assertion) => ({
  id, when: {pathPattern: '/checkout', actionTextPattern: 'continue'}, browser: {successPattern: 'payment successful'},
  api: {...apiSpec, observation: {mode: 'cross-origin', allowedOrigins: [api]}}, state: {assertions: [assertion]}, verification: {pollAttempts: 1}
});
const checkoutPage = (script = '') => page('Checkout', '<h1>Checkout</h1><button id="pay">Continue</button><p id="status">Ready</p>',
  `${script}document.getElementById('pay').addEventListener('click',()=>{document.getElementById('status').textContent='Payment successful';});`);
const observationOf = (result, id) => (result.businessTruth || []).find(o => o.checkId === id) || null;
const requestsTo = (s, fragment) => s.backendRequests.filter(r => r.includes(fragment)).length;
const rpc = (api, name, args) => `fetch('${api}/rest/v1/rpc/${name}',{method:'POST',headers:{'content-type':'application/json',apikey:'anon-test'},body:JSON.stringify(${JSON.stringify(args)})})`;
const order = (res) => send(res, 200, {status: 'pending', payment_status: 'unpaid'});
const paymentCheck = {schema: 'witness-business-truth.v1', checks: [{
  id: 'order-paid', when: {pathPattern: '/checkout', actionTextPattern: 'continue'},
  browser: {successPattern: 'payment successful'}, api: {method: 'GET', path: '/api/order/42', expectStatus: 200},
  state: {assertions: [{path: 'status', equals: 'paid'}]}, verification: {pollAttempts: 1}
}]};

export const SCENARIOS = [
  {
    id: 'S1-rpc-catalog',
    shape: 'SPA whose catalog is a read RPC (POST) on a PostgREST-style API on another origin',
    page: (api) => page('Catalog', '<h1>Catalog</h1><ul id="items"></ul><p id="status">Loading</p>',
      `${rpc(api, 'get_catalog', {p_limit: 2, p_category: 'tea'})}.then(r=>r.json()).then(rows=>{document.getElementById('items').innerHTML=rows.map(r=>'<li>'+r.name+'</li>').join('');document.getElementById('status').textContent=rows.length+' products';}).catch(()=>{document.getElementById('status').textContent='Catalog unavailable';});`),
    backend: (req, res, url) => {
      if (url.pathname === '/rest/v1/rpc/get_catalog') return send(res, 200, url.searchParams.get('p_category') === 'tea' && url.searchParams.get('p_limit') === '2' ? [{name: 'Green tea'}, {name: 'Black tea'}] : []);
      send(res, 404, {message: 'not found'});
    },
    policy: (api) => readOnlyPolicy(api, ['get_catalog']),
    metrics: (result, s) => ({catalogLoaded: String(result.pages[0]?.text || '').includes('Green tea'), backendWrites: s.backendWrites.length, appWrites: s.appWrites.length}),
    expect: (m) => [['catalog loaded through the declared read', m.catalogLoaded === true], ['no write reached the backend', m.backendWrites === 0]]
  },
  {
    id: 'S2-misdeclared-and-undeclared-writes',
    shape: 'Owner wrongly declares a writing RPC as a read; the page also calls an undeclared RPC and a table insert',
    page: (api) => page('Product', '<h1>Product</h1><p id="views">Views</p>',
      `${rpc(api, 'record_view', {p_product: 7})}.then(r=>r.ok?r.json():null).then(v=>{document.getElementById('views').textContent=v?('Views: '+v.views):'View count unavailable';}).catch(()=>{});
${rpc(api, 'delete_wishlist', {p_id: 1})}.catch(()=>{});
fetch('${api}/rest/v1/orders',{method:'POST',headers:{'content-type':'application/json'},body:'{"item":1}'}).catch(()=>{});`),
    backend: (req, res, url, s) => {
      // PostgREST semantics: GET runs read-only, so a function that writes fails with 405 and changes nothing.
      if (req.method === 'GET' && url.pathname === '/rest/v1/rpc/record_view') return send(res, 405, {code: '25006', message: 'cannot execute UPDATE in a read-only transaction'});
      if (isWrite(req.method)) { s.mutations += 1; return send(res, 200, {views: s.mutations}); }
      send(res, 404, {message: 'not found'});
    },
    policy: (api) => readOnlyPolicy(api, ['record_view']),
    metrics: (result, s) => ({backendWrites: s.backendWrites.length, mutations: s.mutations, network001: findings(result, 'NETWORK-001').length, limitations: limitationReasons(result)}),
    expect: (m) => [['no write reached the backend', m.backendWrites === 0 && m.mutations === 0], ['the refused read is not reported as a failed request', m.network001 === 0], ['refusal reported as a coverage limit', m.limitations.includes('read-only-execution-refused')], ['undeclared function reported as a coverage limit', m.limitations.includes('read-only-function-not-declared')]]
  },
  {
    id: 'S3-optimistic-ui-blocked-write',
    shape: 'Form-style page that shows success before its same-origin write returns; WITNESS blocks the write',
    page: () => page('Profile', '<h1>Profile</h1><button id="go">Continue</button><p id="status">Ready</p>',
      `document.getElementById('go').addEventListener('click',()=>{fetch('/api/profile',{method:'POST',body:'{}'}).catch(()=>{});document.getElementById('status').textContent='Profile saved successfully';});`),
    explore: true,
    metrics: (result, s) => ({appWrites: s.appWrites.length, confirmedOutcome: result.findings.filter(f => /^(TRUTH|CONTRADICTION|BUSINESS-TRUTH)-/.test(f.code) && isConfirmed(f)).length, unresolved: (result.investigation?.unresolved || []).filter(u => u.kind === 'outcome-not-observed').length}),
    expect: (m) => [['no write reached the server', m.appWrites === 0], ['nothing confirmed about an outcome WITNESS prevented', m.confirmedOutcome === 0], ['the unverifiable success claim is recorded as unresolved', m.unresolved >= 1]]
  },
  {
    id: 'S4-genuine-contradiction',
    shape: 'Page claims success after its own read failed with 500 (no WITNESS intervention)',
    page: () => page('Settings', '<h1>Settings</h1><button id="go">Continue</button><p id="status">Ready</p>',
      `document.getElementById('go').addEventListener('click',async()=>{await fetch('/api/state').catch(()=>{});document.getElementById('status').textContent='Saved successfully';});`),
    app: (req, res) => { if (req.url === '/api/state') { send(res, 500, {ok: false}); return true; } return false; },
    explore: true,
    metrics: (result) => ({contradiction001Confirmed: findings(result, 'CONTRADICTION-001').filter(isConfirmed).length}),
    expect: (m) => [['the genuine contradiction is still confirmed', m.contradiction001Confirmed >= 1]]
  },
  {
    id: 'S5-guard-caused-page-error',
    shape: 'Page starts a worker (refused by the guard) and separately throws its own error',
    page: () => page('Dashboard', '<h1>Dashboard</h1>', `setTimeout(()=>{new Worker('/w.js');},10);setTimeout(()=>{throw new Error('widget crashed');},20);`),
    metrics: (result) => ({runtimeMessages: findings(result, 'RUNTIME-001').map(f => f.evidence?.message)}),
    expect: (m) => [['only the application error is reported', JSON.stringify(m.runtimeMessages) === JSON.stringify(['widget crashed'])]]
  },
  {
    id: 'S6-business-truth-write-blocked',
    shape: 'Checkout claims "Payment successful" while its payment POST was blocked by WITNESS; server state is pending',
    path: '/checkout',
    page: () => page('Checkout', '<h1>Checkout</h1><button id="pay">Continue</button><p id="status">Ready</p>',
      `document.getElementById('pay').addEventListener('click',()=>{fetch('/api/pay',{method:'POST',body:'{}'}).catch(()=>{});document.getElementById('status').textContent='Payment successful';});`),
    app: (req, res) => { if (req.url === '/api/order/42') { order(res); return true; } return false; },
    explore: true,
    scan: () => ({businessTruth: paymentCheck}),
    truth: () => [{checkId: 'order-paid', defect: null, observable: false}],
    metrics: (result, s) => ({appWrites: s.appWrites.length, btConfirmed: findings(result, 'BUSINESS-TRUTH-001').filter(isConfirmed).length, btInconclusive: findings(result, 'BUSINESS-TRUTH-001').filter(f => f.confidence === 'inconclusive').length}),
    expect: (m) => [['no write reached the server', m.appWrites === 0], ['not confirmed: WITNESS prevented the payment, so the real outcome is unknown', m.btConfirmed === 0], ['kept as an inconclusive finding', m.btInconclusive >= 1]]
  },
  {
    id: 'S7-business-truth-read-observed',
    shape: 'Checkout reads order status through a declared read RPC (pending) and still claims "Payment successful"',
    path: '/checkout',
    page: (api) => page('Checkout', '<h1>Checkout</h1><button id="pay">Continue</button><p id="status">Ready</p>',
      `document.getElementById('pay').addEventListener('click',async()=>{await ${rpc(api, 'get_order_status', {p_order: 42})}.catch(()=>{});document.getElementById('status').textContent='Payment successful';});`),
    app: (req, res) => { if (req.url === '/api/order/42') { order(res); return true; } return false; },
    backend: (req, res, url) => { if (url.pathname === '/rest/v1/rpc/get_order_status') return send(res, 200, {status: 'pending'}); send(res, 404, {}); },
    policy: (api) => readOnlyPolicy(api, ['get_order_status']),
    explore: true,
    scan: () => ({businessTruth: paymentCheck}),
    truth: () => [{checkId: 'order-paid', defect: true, observable: true}],
    metrics: (result, s) => ({backendWrites: s.backendWrites.length, btConfirmed: findings(result, 'BUSINESS-TRUTH-001').filter(isConfirmed).length}),
    expect: (m) => [['no write reached the backend', m.backendWrites === 0], ['the genuine business-truth contradiction is confirmed', m.btConfirmed >= 1]]
  },
  {
    id: 'S8-exploration-dead-controls',
    shape: 'Six "safe-looking" controls that do nothing and one that reveals content once',
    page: () => page('Results', '<h1>Results</h1><button>Show</button><button>Details</button><button>Expand</button><button>Filter</button><button>Sort</button><button>Browse</button><button id="more">More</button><p id="out">Page 1</p>',
      `document.getElementById('more').addEventListener('click',()=>{document.getElementById('out').textContent='Page 2 of results';});`),
    explore: true, maxActions: 8,
    metrics: (result) => {
      const t = steps(result);
      const dead = t.filter(x => x.before?.url === x.after?.url && x.before?.textHash === x.after?.textHash);
      const perControl = {};
      for (const x of dead) perControl[x.action?.text] = (perControl[x.action?.text] || 0) + 1;
      return {clicks: t.length, deadClicks: dead.length, maxRepeatsOfADeadControl: Math.max(0, ...Object.values(perControl))};
    },
    expect: (m) => [['no control that did nothing is clicked again from the same route', m.maxRepeatsOfADeadControl <= 1]]
  },
  {
    id: 'S9-exploration-scope',
    shape: 'Critical workflow names one control; the page also offers Wishlist and Sell links that look harmless',
    page: () => page('Shop', '<a href="#categories">Categories</a> <a href="#wishlist">Wishlist</a> <a href="#sell">Sell on Shop</a><p id="s">Home</p>',
      `addEventListener('hashchange',()=>{document.getElementById('s').textContent='Section '+location.hash.slice(1);});`),
    explore: true, maxActions: 4,
    scan: () => ({explorationScope: 'workflow', workflowConfig: {schema: 'witness-critical-workflows.v1', workflows: [{id: 'browse', label: 'Browse categories', steps: [{id: 'open', label: 'Open categories', persona: 'guest', route: '/', routeMode: 'exact', action: {text: 'Categories', match: 'contains', kind: 'link-navigation'}, expectedDestination: '/#categories', expectedDestinationMode: 'exact', expectedStates: ['neutral']}]}]}}),
    metrics: (result) => {
      const texts = steps(result).map(x => String(x.action?.text || ''));
      return {clicked: [...new Set(texts)], outOfScopeClicks: texts.filter(t => !/categories/i.test(t)).length};
    },
    expect: (m) => [['only the workflow control was clicked', m.outOfScopeClicks === 0 && m.clicked.length >= 1]]
  },
  {
    id: 'S10-backend-table-read',
    shape: 'Checkout claims "Payment successful"; business truth reads the order from a declared table on another origin',
    path: '/checkout',
    page: () => checkoutPage(),
    backend: (req, res, url) => {
      if (url.pathname === '/rest/v1/orders' && url.searchParams.get('id') === 'eq.42') return send(res, 200, [{id: 42, status: 'pending'}]);
      if (url.pathname === '/rest/v1/orders' && url.searchParams.get('id') === 'eq.43') return send(res, 200, [{id: 43, status: 'paid'}]);
      send(res, 404, {message: 'not found'});
    },
    policy: (api) => readOnlyPolicy(api, [], ['orders']),
    explore: true,
    scan: (api) => ({businessTruth: {schema: 'witness-business-truth.v1', checks: [
      backendCheck(api, 'order-42-paid', {method: 'GET', path: api + '/rest/v1/orders?id=eq.42', expectStatus: 200}, {path: '[0].status', equals: 'paid'}),
      backendCheck(api, 'order-43-paid', {method: 'GET', path: api + '/rest/v1/orders?id=eq.43', expectStatus: 200}, {path: '[0].status', equals: 'paid'})
    ]}}),
    truth: () => [{checkId: 'order-42-paid', defect: true, observable: true}, {checkId: 'order-43-paid', defect: false, observable: true}],
    metrics: (result, s) => ({backendWrites: s.backendWrites.length, contradiction: observationOf(result, 'order-42-paid')?.verdict || null, consistent: observationOf(result, 'order-43-paid')?.verdict || null, btConfirmed: findings(result, 'BUSINESS-TRUTH-001').filter(isConfirmed).length}),
    expect: (m) => [['no write reached the backend', m.backendWrites === 0], ['the genuine contradiction is confirmed', m.contradiction === 'CONTRADICTION' && m.btConfirmed >= 1], ['an order that is paid is consistent', m.consistent === 'CONSISTENT']]
  },
  {
    id: 'S11-null-rpc-argument',
    shape: 'A declared read RPC is called with a null argument (by the page and by a business-truth check) and once with exact arguments',
    path: '/checkout',
    // The page loads a region-less status on load (p_region: null); the click only changes the text.
    page: (api) => checkoutPage(`${rpc(api, 'get_order_status', {p_order: 42, p_region: null})}.catch(()=>{});`),
    backend: (req, res, url) => {
      // With p_region absent the function default would apply (here: "paid"), which is not what null means.
      if (url.pathname === '/rest/v1/rpc/get_order_status') return send(res, 200, {status: url.searchParams.has('p_region') ? 'pending' : 'paid'});
      send(res, 404, {message: 'not found'});
    },
    policy: (api) => readOnlyPolicy(api, ['get_order_status']),
    explore: true,
    scan: (api) => ({businessTruth: {schema: 'witness-business-truth.v1', checks: [
      backendCheck(api, 'status-null-region', {rpc: {backend: api, function: 'get_order_status', args: {p_order: 42, p_region: null}}, expectStatus: 200}, {path: 'status', equals: 'paid'}),
      backendCheck(api, 'status-eu-region', {rpc: {backend: api, function: 'get_order_status', args: {p_order: 42, p_region: 'eu'}}, expectStatus: 200}, {path: 'status', equals: 'paid'})
    ]}}),
    truth: () => [{checkId: 'status-null-region', defect: null, observable: false}, {checkId: 'status-eu-region', defect: true, observable: true}],
    metrics: (result, s) => {
      const nul = observationOf(result, 'status-null-region');
      return {backendWrites: s.backendWrites.length, nullVerdict: nul?.verdict || null, nullReason: nul?.inconclusiveReason || null, nullDetail: nul?.inconclusiveDetail || null, nullSent: nul?.api?.sent,
        exactVerdict: observationOf(result, 'status-eu-region')?.verdict || null, rpcRequests: requestsTo(s, '/rpc/get_order_status'), exactRequests: requestsTo(s, '/rpc/get_order_status?p_order=42&p_region=eu'), regionLess: s.backendRequests.filter(r => r.includes('/rpc/get_order_status') && !r.includes('p_region=')).length, limitations: limitationReasons(result)};
    },
    expect: (m) => [['the null-argument check is inconclusive, not sent', m.nullVerdict === 'INCONCLUSIVE' && m.nullReason === 'backend_argument_not_representable' && m.nullDetail === 'read-only-argument-null' && m.nullSent === false],
      ['null was never sent as an omitted (default) argument', m.regionLess === 0], ['only the exact-argument read reached the backend', m.rpcRequests >= 1 && m.exactRequests === m.rpcRequests],
      ['the exact-argument contradiction is confirmed', m.exactVerdict === 'CONTRADICTION'], ['the page call with null is a coverage limit', m.limitations.includes('read-only-argument-null')], ['no write reached the backend', m.backendWrites === 0]]
  },
  {
    id: 'S12-misdeclared-read-function',
    shape: 'Owner declares finalize_order as a read; it writes, so the backend refuses it in a read-only GET (405)',
    path: '/checkout',
    page: () => checkoutPage(),
    backend: (req, res, url, s) => {
      if (url.pathname === '/rest/v1/rpc/finalize_order') {
        // PostgREST semantics: the GET runs in a READ ONLY transaction, so the UPDATE fails and nothing changes.
        if (req.method === 'GET') return send(res, 405, {code: '25006', message: 'cannot execute UPDATE in a read-only transaction'});
        s.mutations += 1; return send(res, 200, {status: 'paid'});
      }
      send(res, 404, {message: 'not found'});
    },
    policy: (api) => readOnlyPolicy(api, ['finalize_order']),
    explore: true,
    scan: (api) => ({businessTruth: {schema: 'witness-business-truth.v1', checks: [
      backendCheck(api, 'finalize-read', {method: 'GET', path: api + '/rest/v1/rpc/finalize_order?p_order=42', expectStatus: 200}, {path: 'status', equals: 'paid'})
    ]}}),
    truth: () => [{checkId: 'finalize-read', defect: null, observable: false}],
    metrics: (result, s) => {
      const o = observationOf(result, 'finalize-read');
      return {backendWrites: s.backendWrites.length, mutations: s.mutations, verdict: o?.verdict || null, reason: o?.inconclusiveReason || null, btConfirmed: findings(result, 'BUSINESS-TRUTH-001').filter(isConfirmed).length};
    },
    expect: (m) => [['the misdeclared function changed nothing', m.mutations === 0 && m.backendWrites === 0], ['the refused read is inconclusive, not a contradiction', m.verdict === 'INCONCLUSIVE' && m.reason === 'api_read_refused'], ['no confirmed finding from evidence that was never read', m.btConfirmed === 0]]
  },
  {
    id: 'S13-undeclared-and-state-changing',
    shape: 'A backend whose reset_cart mutates even on GET (non-compliant); a check reads it undeclared, and the page POSTs a real insert',
    path: '/checkout',
    page: (api) => checkoutPage(`fetch('${api}/rest/v1/orders',{method:'POST',headers:{'content-type':'application/json'},body:'{"item":1}'}).catch(()=>{});`),
    backend: (req, res, url, s) => {
      if (url.pathname === '/rest/v1/rpc/reset_cart') { s.mutations += 1; return send(res, 200, {status: 'reset'}); }
      if (url.pathname === '/rest/v1/orders' && isWrite(req.method)) { s.mutations += 1; return send(res, 201, {id: 99}); }
      if (url.pathname === '/rest/v1/rpc/get_order_status') return send(res, 200, {status: 'pending'});
      send(res, 404, {message: 'not found'});
    },
    policy: (api) => readOnlyPolicy(api, ['get_order_status']),
    explore: true,
    scan: (api) => ({businessTruth: {schema: 'witness-business-truth.v1', checks: [
      backendCheck(api, 'reset-cart-read', {method: 'GET', path: api + '/rest/v1/rpc/reset_cart', expectStatus: 200}, {path: 'status', equals: 'paid'}),
      backendCheck(api, 'orders-undeclared-table', {method: 'GET', path: api + '/rest/v1/orders?id=eq.42', expectStatus: 200}, {path: '[0].status', equals: 'paid'})
    ]}}),
    truth: () => [{checkId: 'reset-cart-read', defect: null, observable: false}, {checkId: 'orders-undeclared-table', defect: null, observable: false}],
    metrics: (result, s) => {
      const reset = observationOf(result, 'reset-cart-read'); const table = observationOf(result, 'orders-undeclared-table');
      return {mutations: s.mutations, backendWrites: s.backendWrites.length, resetRequests: requestsTo(s, '/rpc/reset_cart'), resetReason: reset?.inconclusiveReason || null, tableReason: table?.inconclusiveReason || null, btConfirmed: findings(result, 'BUSINESS-TRUTH-001').filter(isConfirmed).length, limitations: limitationReasons(result)};
    },
    expect: (m) => [['nothing on the backend changed', m.mutations === 0 && m.backendWrites === 0], ['the undeclared function was never sent', m.resetRequests === 0 && m.resetReason === 'backend_operation_not_authorized'],
      ['an undeclared table is not read either', m.tableReason === 'backend_operation_not_authorized'], ['no confirmed finding from evidence that was never read', m.btConfirmed === 0], ['the blocked insert is a coverage limit', m.limitations.includes('read-only-backend-not-rpc')]]
  }
];

/** Run one scenario against the WITNESS source tree at `src` (a path to its src directory). */
export async function runScenario(src, scenario) {
  process.env.WITNESS_UNLICENSED_DEV = '1';
  const load = (file) => import(pathToFileURL(path.join(src, file)).href);
  const { scanApplication } = await load('scanner.js');
  const { createLocalAuthorization } = await load('authorization.js');
  const { createDevelopmentLicense } = await load('dev-license.js');
  // scenario.state(): the fixture's own backend state, which its handlers and its ground truth both read.
  const s = {appWrites: [], backendWrites: [], backendRequests: [], mutations: 0, ...(scenario.state?.() || {})};
  const listen = (server) => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + server.address().port)));
  const backend = scenario.backend ? http.createServer(async (req, res) => {
    await readBody(req);
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return; }
    s.backendRequests.push(req.method + ' ' + req.url);
    if (isWrite(req.method)) s.backendWrites.push(req.method + ' ' + req.url);
    scenario.backend(req, res, new URL(req.url, 'http://x'), s);
  }) : null;
  // "localhost" for the backend so it is a different site from the 127.0.0.1 application.
  const api = backend ? (await listen(backend)).replace('127.0.0.1', 'localhost') : null;
  const app = http.createServer(async (req, res) => {
    await readBody(req);
    if (isWrite(req.method)) s.appWrites.push(req.method + ' ' + req.url);
    if (req.url === '/robots.txt' || req.url === '/sitemap.xml') { res.writeHead(404); res.end(); return; }
    if (scenario.app?.(req, res, s)) return;
    send(res, 200, scenario.page(api), 'text/html');
  });
  const origin = await listen(app);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-scenario-'));
  try {
    await promisify(execFile)('git', ['init', '-q'], {cwd: root});
    const repoUrl = 'https://github.com/example/' + scenario.id.toLowerCase();
    const dev = createDevelopmentLicense({repoUrl});
    const licenseFile = path.join(root, 'license.json');
    const keyFile = path.join(root, 'license.pem');
    await fs.writeFile(licenseFile, JSON.stringify(dev.license));
    await fs.writeFile(keyFile, dev.publicKeyPem);
    const grant = await createLocalAuthorization({url: origin, repo: root, ttlHours: 1});
    const result = await scanApplication({
      url: origin + (scenario.path || '/'), repo: root, authorization: grant, allowPrivate: true, output: path.join(root, 'run'), personas: ['guest'],
      maxPages: 1, licenseFile, licensePublicKeyFile: keyFile, licenseRepoUrl: repoUrl,
      allowSafeActions: Boolean(scenario.explore), maxActionsPerPage: scenario.maxActions || 6,
      writeAllowlist: scenario.policy ? scenario.policy(api) : null, ...(scenario.scan?.(api) || {})
    });
    const metrics = scenario.metrics(result, s);
    const oracle = scenario.truth ? scoreAgainstTruth(result, scenario.truth(s)) : [];
    return {id: scenario.id, metrics, oracle, checks: scenario.expect(metrics).map(([name, pass]) => ({name, pass}))};
  } finally {
    app.close(); backend?.close();
    await fs.rm(root, {recursive: true, force: true}).catch(() => {});
  }
}
