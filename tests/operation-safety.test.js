import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReadOnlyBackends, readOnlyRewrite } from '../src/operation-safety.js';
import { evaluateRequest, parseWriteAllowlist } from '../src/write-guard.js';
import { InterventionLedger, adjudicateTransition, isInterventionSignal } from '../src/interventions.js';

const API = 'https://api.example.test';
const policy = (functions = ['get_catalog'], extra = {}) => ({schema: 'witness-write-allowlist.v1', entries: [], readOnlyBackends: [{adapter: 'postgrest-rpc', origin: API, functions, reason: 'reads', ...extra}]});
const backends = parseReadOnlyBackends(policy());
const call = (body, extra = {}) => readOnlyRewrite({method: 'POST', url: API + '/rest/v1/rpc/get_catalog', postData: JSON.stringify(body), headers: {'content-type': 'application/json', apikey: 'k'}, ...extra}, backends);

test('read-only backends are validated and fail closed', () => {
  assert.deepEqual(parseReadOnlyBackends({schema: 'witness-write-allowlist.v1', entries: []}), []);
  // Existing readers of the same file ignore the new field.
  assert.deepEqual(parseWriteAllowlist(policy()), []);
  for (const bad of [
    {origin: 'http://api.example.test'}, {origin: API + '/rest'}, {origin: 'https://user:pw@api.example.test'},
    {functions: ['*']}, {functions: []}, {reason: ''}, {adapter: 'rest'}, {basePath: '/rest/../v1'}
  ]) assert.throws(() => parseReadOnlyBackends(policy(['get_catalog'], bad)), /WRITE_ALLOWLIST_INVALID|readOnlyBackends/, JSON.stringify(bad));
  // Plain http only on loopback.
  assert.equal(parseReadOnlyBackends({readOnlyBackends: [{adapter: 'postgrest-rpc', origin: 'http://127.0.0.1:54321', functions: ['f'], reason: 'r'}]})[0].origin, 'http://127.0.0.1:54321');
});

test('a declared read RPC is re-issued as GET with the same arguments, never sent as POST', () => {
  const out = call({p_limit: 2, p_tags: ['a', 'b'], p_active: true});
  assert.equal(out.allowed, true);
  assert.equal(out.rewrite.method, 'GET');
  const url = new URL(out.rewrite.url);
  assert.equal(url.pathname, '/rest/v1/rpc/get_catalog');
  assert.deepEqual(Object.fromEntries(url.searchParams), {p_limit: '2', p_tags: '{a,b}', p_active: 'true'});
  assert.equal(out.rewrite.headers.apikey, 'k');
  assert.equal(out.rewrite.headers['content-type'], undefined);
  assert.equal(out.operation.enforcement, 'postgrest-get-read-only-transaction');
  // Schema selection header moves from the POST form to the GET form.
  assert.equal(call({}, {headers: {'Content-Profile': 'api'}}).rewrite.headers['Accept-Profile'], 'api');
});

test('anything the rewrite cannot represent exactly is refused, not approximated', () => {
  assert.equal(call({p: null}).reason, 'read-only-argument-null');
  assert.equal(call({p: {nested: 1}}).reason, 'read-only-argument-not-scalar');
  assert.equal(call({p: ['a,b']}).reason, 'read-only-argument-not-scalar');
  assert.equal(call({}, {headers: {prefer: 'tx=commit'}}).reason, 'read-only-prefer-unsupported');
  assert.equal(call({}, {headers: {'x-http-method-override': 'GET'}}).reason, 'method-override');
  assert.equal(call({}, {postData: 'a=1', headers: {'content-type': 'application/x-www-form-urlencoded'}}).reason, 'read-only-body-not-json');
  assert.equal(call({}, {bodyUnavailable: true}).reason, 'body-not-inspectable');
  assert.equal(readOnlyRewrite({method: 'POST', url: API + '/rest/v1/rpc/delete_all', postData: '{}'}, backends).reason, 'read-only-function-not-declared');
  assert.equal(readOnlyRewrite({method: 'POST', url: API + '/rest/v1/orders', postData: '{}'}, backends).reason, 'read-only-backend-not-rpc');
  assert.equal(readOnlyRewrite({method: 'PATCH', url: API + '/rest/v1/rpc/get_catalog'}, backends), null);
  assert.equal(readOnlyRewrite({method: 'POST', url: 'https://other.test/rest/v1/rpc/get_catalog'}, backends), null);
});

test('the guard only rewrites for declared backends; everything else keeps the existing decision', () => {
  const opts = {allowedOrigin: 'https://app.example.test', readOnlyBackends: backends};
  assert.equal(evaluateRequest({method: 'POST', url: API + '/rest/v1/rpc/get_catalog', postData: '{}'}, opts).reason, 'read-only-rewrite');
  assert.equal(evaluateRequest({method: 'POST', url: API + '/rest/v1/rpc/get_catalog', postData: '{}'}, {allowedOrigin: 'https://app.example.test'}).reason, 'write-to-other-origin');
  assert.equal(evaluateRequest({method: 'POST', url: 'https://ads.test/collect', postData: '{}'}, opts).reason, 'write-to-other-origin');
  assert.equal(evaluateRequest({method: 'DELETE', url: API + '/rest/v1/rpc/get_catalog'}, opts).allowed, false);
  assert.equal(evaluateRequest({method: 'POST', url: 'https://app.example.test/api/x', postData: '{}'}, opts).reason, 'write-not-allowlisted');
});

test('the ledger separates what WITNESS did from what the target did', () => {
  const ledger = new InterventionLedger();
  ledger.record({kind: 'blocked', method: 'POST', url: 'https://app.test/api/pay', reason: 'write-not-allowlisted'});
  ledger.record({kind: 'rewritten', method: 'POST', url: API + '/rest/v1/rpc/get_catalog', reason: 'read-only-rewrite'});
  ledger.record({kind: 'refused', method: 'POST', url: API + '/rest/v1/rpc/record_view', reason: 'read-only-execution-refused', status: 405});
  const net = ledger.annotate([
    {method: 'POST', url: 'https://app.test/api/pay', status: null},
    {method: 'POST', url: API + '/rest/v1/rpc/record_view', status: 405},
    {method: 'GET', url: 'https://app.test/api/state', status: 500}
  ]);
  assert.deepEqual(net.map(n => n.intervention?.kind || null), ['blocked', 'refused', null]);
  assert.deepEqual(ledger.summary(), {total: 3, blocked: 1, rewritten: 1, refused: 1});
  const limits = ledger.coverageLimitations();
  assert.deepEqual(limits.map(l => l.reason).sort(), ['read-only-execution-refused', 'write-not-allowlisted']);
  assert.ok(limits.every(l => l.required && l.examples.every(e => !e.includes('?'))));
  assert.ok(isInterventionSignal('Failed to load resource: net::ERR_BLOCKED_BY_CLIENT'));
  assert.ok(isInterventionSignal('SecurityError: This worker cannot be guarded by the WITNESS write guard, so it was not started.'));
  assert.equal(isInterventionSignal('TypeError: x is undefined'), false);
});

test('adjudication: WITNESS-prevented outcomes are inconclusive, genuine failures are not', () => {
  const blocked = [{method: 'POST', url: 'https://app.test/api/pay', status: null, intervention: {id: 'iv-1', kind: 'blocked', reason: 'write-not-allowlisted'}}];
  const genuine = [{method: 'GET', url: 'https://app.test/api/state', status: 500}];
  const rewritten = [{method: 'POST', url: API + '/rest/v1/rpc/get_order', status: 200, intervention: {id: 'iv-2', kind: 'rewritten', reason: 'read-only-rewrite'}}];
  const bt = {code: 'BUSINESS-TRUTH-001', confidence: 'confirmed', severity: 'high', evidence: {}};
  const before = {text: 'Checkout Ready'}; const after = {text: 'Checkout Payment successful'};
  const a = adjudicateTransition({findings: [bt], network: blocked, before, after});
  assert.equal(a.findings[0].confidence, 'inconclusive');
  assert.equal(a.findings[0].adjudication.reason, 'witness-intervention');
  assert.equal(a.findings[0].adjudication.previousConfidence, 'confirmed');
  assert.equal(a.unresolved, null);
  // A read the backend actually ran is evidence, so the business-truth finding stays confirmed.
  assert.equal(adjudicateTransition({findings: [bt], network: rewritten, before, after}).findings[0].confidence, 'confirmed');
  // A contradiction backed by a genuine target failure stays confirmed even when something else was blocked.
  const c1 = {code: 'CONTRADICTION-001', confidence: 'confirmed'};
  assert.equal(adjudicateTransition({findings: [c1], network: [...blocked, ...genuine], before, after}).findings[0].confidence, 'confirmed');
  // Page-level and non-outcome findings are never touched.
  assert.equal(adjudicateTransition({findings: [{code: 'A11Y-001', confidence: 'confirmed'}], network: blocked, before, after}).findings[0].confidence, 'confirmed');
  // No finding, but the page claimed an outcome WITNESS prevented: unresolved, not silent.
  const u = adjudicateTransition({findings: [], network: blocked, before, after, persona: 'guest', page: 'https://app.test/checkout'});
  assert.equal(u.unresolved.kind, 'outcome-not-observed');
  assert.equal(u.unresolved.uiClaim.kind, 'success');
  // Nothing claimed: a coverage limit (in the ledger), not an unresolved claim.
  assert.equal(adjudicateTransition({findings: [], network: blocked, before, after: {text: 'Checkout Ready Order summary'}}).unresolved, null);
});
