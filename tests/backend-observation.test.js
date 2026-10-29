import test from 'node:test';
import assert from 'node:assert/strict';
import { ADAPTER_CAPABILITIES, authorizeBackendRead, backendRpcUrl, encodeRpcArguments, parseReadOnlyBackends, readOnlyRewrite } from '../src/operation-safety.js';
import { evaluateBusinessTruthObservation, loadBusinessTruthContractsObject } from '../src/business-truth.js';

const API = 'https://api.example.test';
const backends = parseReadOnlyBackends({readOnlyBackends: [{adapter: 'postgrest-rpc', origin: API, functions: ['get_order'], tables: ['orders'], reason: 'reads'}]});
const rewrite = (body) => readOnlyRewrite({method: 'POST', url: API + '/rest/v1/rpc/get_order', postData: body, headers: {'content-type': 'application/json'}}, backends);

test('null arguments are never re-encoded as something else', () => {
  assert.equal(ADAPTER_CAPABILITIES['postgrest-rpc'].nullArguments, 'unsupported');
  assert.equal(encodeRpcArguments({p: null}).reason, 'read-only-argument-null');
  assert.equal(encodeRpcArguments({p: ['a', null]}).reason, 'read-only-argument-null');
  // An unquoted NULL inside a PostgreSQL array literal is SQL NULL, so the text cannot be sent there.
  assert.equal(encodeRpcArguments({p: ['NULL']}).reason, 'read-only-argument-null');
  assert.equal(encodeRpcArguments({p: 'null'}).reason, 'read-only-argument-null-text');
  assert.equal(rewrite('{"p_order":42,"p_region":null}').reason, 'read-only-argument-null');
  const built = backendRpcUrl({backend: API, function: 'get_order', args: {p_order: 42, p_region: null}}, backends);
  // The refusal names the argument, so a report can say which value has no exact form.
  assert.deepEqual(built, {reason: 'backend_argument_not_representable', detail: 'read-only-argument-null', argument: 'p_region'});
  assert.equal(rewrite('{"p_order":42,"p_region":null}').argument, 'p_region');
});

test('re-issued arguments keep their exact meaning or are refused', () => {
  const params = (body) => Object.fromEntries(new URL(rewrite(body).rewrite.url).searchParams);
  // Numbers are forwarded as the text the page sent, not as a JavaScript double.
  assert.deepEqual(params('{"a":9007199254740993,"b":1.50,"c":[1,2.0]}'), {a: '9007199254740993', b: '1.50', c: '{1,2.0}'});
  assert.equal(rewrite('{"a":1e3}').reason, 'read-only-argument-number-inexact');
  assert.equal(encodeRpcArguments({a: 2 ** 60}).reason, 'read-only-argument-number-inexact');
  assert.equal(rewrite('{"a":1,"a":2}').reason, 'read-only-body-duplicate-key');
  // A key repeated only inside a nested value, or a colon inside a string, is not a duplicate.
  assert.equal(rewrite('{"a":"x:y","b":[{"a":1}]}').reason, 'read-only-argument-not-scalar');
  assert.deepEqual(params('{"a":"x:y","b":"a"}'), {a: 'x:y', b: 'a'});
  assert.equal(rewrite('{"select":"*"}').reason, 'read-only-argument-name-reserved');
  assert.equal(rewrite('{"p":{"x":1}}').reason, 'read-only-argument-not-scalar');
});

test('backend reads must name a declared function or table', () => {
  assert.equal(authorizeBackendRead({url: API + '/rest/v1/orders?id=eq.42'}, backends).operation.table, 'orders');
  assert.equal(authorizeBackendRead({url: API + '/rest/v1/rpc/get_order?p_order=1'}, backends).operation.functionName, 'get_order');
  assert.equal(authorizeBackendRead({url: API + '/rest/v1/rpc/reset_cart'}, backends).reason, 'backend_operation_not_authorized');
  assert.equal(authorizeBackendRead({url: API + '/rest/v1/users'}, backends).reason, 'backend_operation_not_authorized');
  assert.equal(authorizeBackendRead({url: API + '/auth/v1/user'}, backends).reason, 'backend_operation_not_authorized');
  assert.equal(authorizeBackendRead({method: 'POST', url: API + '/rest/v1/orders'}, backends).reason, 'backend_method_not_read_only');
  assert.equal(authorizeBackendRead({url: 'https://other.test/rest/v1/orders'}, backends), null);
  assert.equal(backendRpcUrl({backend: 'https://other.test', function: 'get_order'}, backends).reason, 'backend_not_declared');
  assert.equal(backendRpcUrl({backend: API, function: 'reset_cart'}, backends).reason, 'backend_operation_not_authorized');
  assert.equal(backendRpcUrl({backend: API, function: 'get_order', args: {p_order: 42}}, backends).url, API + '/rest/v1/rpc/get_order?p_order=42');
  // A declared table is read-only: a POST to it is never re-issued.
  assert.equal(readOnlyRewrite({method: 'POST', url: API + '/rest/v1/orders', postData: '{}'}, backends).reason, 'read-only-backend-not-rpc');
  assert.throws(() => parseReadOnlyBackends({readOnlyBackends: [{adapter: 'postgrest-rpc', origin: API, reason: 'r'}]}), /at least one function or table/);
});

const check = (api = {path: '/api/order/42', expectStatus: 200}) => ({id: 'order', when: {pathPattern: '/checkout'}, browser: {successPattern: 'payment successful'}, api, state: {assertions: [{path: 'status', equals: 'paid'}]}});
const observe = (status, json) => evaluateBusinessTruthObservation(check(), {browser: {url: 'https://app.test/checkout', text: 'Payment successful'}, api: {url: 'https://app.test/api/order/42', status, jsonValid: Boolean(json), json}});

test('unavailable evidence is never a contradiction; a genuine disagreement still is', () => {
  // 405: the backend refused the read (a misdeclared function that writes). Nothing was read.
  const refused = observe(405, {message: 'cannot execute UPDATE in a read-only transaction'});
  assert.equal(refused.verdict, 'INCONCLUSIVE');
  assert.equal(refused.inconclusiveReason, 'api_read_refused');
  assert.equal(refused.finding, null);
  assert.equal(observe(200, {status: 'pending'}).verdict, 'CONTRADICTION');
  assert.equal(observe(200, {status: 'paid'}).verdict, 'CONSISTENT');
});

test('business-truth checks: rpc reads need an explicit cross-origin grant; writes are never allowed', () => {
  const load = (api) => loadBusinessTruthContractsObject({schema: 'witness-business-truth.v1', checks: [check(api)]});
  const rpc = {backend: API, function: 'get_order', args: {p_order: 42}};
  assert.equal(load({rpc, observation: {mode: 'cross-origin', allowedOrigins: [API]}}).length, 1);
  assert.throws(() => load({rpc}), /cross-origin/);
  assert.throws(() => load({rpc, observation: {mode: 'cross-origin', allowedOrigins: ['https://other.test']}}), /allowedOrigins/);
  assert.throws(() => load({rpc, path: '/x', observation: {mode: 'cross-origin', allowedOrigins: [API]}}), /either/);
  assert.throws(() => load({rpc: {backend: API, function: 'get_order', args: []}, observation: {mode: 'cross-origin', allowedOrigins: [API]}}), /args/);
  assert.throws(() => load({path: '/api/pay', method: 'POST'}), /non-read-only/);
});
