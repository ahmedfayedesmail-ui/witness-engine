import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateRequest, getOperationDecision, mutatingActionIn, parseDeclaredReads, readWritePolicy } from '../src/write-guard.js';

const ORIGIN = 'http://127.0.0.1:4000';
const declaredReads = parseDeclaredReads({declaredReads: [{method: 'GET', path: '/api/catalog', reason: 'catalog list'}, {method: 'GET', path: '/api/products/*', reason: 'product detail'}]});
const decide = (url, resourceType, extra = {}) => getOperationDecision({method: 'GET', url: ORIGIN + url, resourceType}, {allowedOrigin: ORIGIN, declaredReads, startUrl: ORIGIN + '/', ...extra});

test('ordinary navigation and static assets are not affected', () => {
  assert.deepEqual(decide('/about', 'document'), {allowed: true, semantics: 'navigation'});
  assert.deepEqual(decide('/', 'document'), {allowed: true, semantics: 'navigation'});
  for (const t of ['script', 'stylesheet', 'image', 'font', 'media']) assert.equal(decide('/assets/delete-icon.png', t).semantics, 'static');
  assert.equal(getOperationDecision({method: 'OPTIONS', url: ORIGIN + '/api/x'}).semantics, 'preflight');
});

test('declared reads are sent as declared, under either policy', () => {
  assert.deepEqual(decide('/api/catalog', 'fetch'), {allowed: true, semantics: 'declared-read'});
  assert.equal(decide('/api/products/7', 'xhr', {getPolicy: 'declared-only'}).semantics, 'declared-read');
  // A business-truth read WITNESS is making, or a declared backend operation, counts as declared.
  assert.equal(decide('/api/state', 'fetch', {getPolicy: 'declared-only', isDeclaredRead: (m, u) => m === 'GET' && u.endsWith('/api/state')}).semantics, 'declared-read');
  // Declared paths apply to the authorized origin only.
  assert.equal(getOperationDecision({method: 'GET', url: 'https://other.test/api/catalog', resourceType: 'fetch'}, {allowedOrigin: ORIGIN, declaredReads}).semantics, 'unverified-read');
});

test('an undeclared API read is sent and recorded (observe), or not sent (declared-only)', () => {
  assert.deepEqual(decide('/api/visit', 'fetch'), {allowed: true, semantics: 'unverified-read'});
  assert.deepEqual(decide('/api/visit', 'xhr', {getPolicy: 'declared-only'}), {allowed: false, reason: 'read-not-declared', semantics: 'undeclared-read'});
  // Navigation is never refused for being undeclared.
  assert.equal(decide('/about', 'document', {getPolicy: 'declared-only'}).allowed, true);
});

test('a GET whose URL names a state-changing action is not sent, for API calls and navigation alike', () => {
  for (const [url, type, action] of [['/logout', 'document', 'logout'], ['/api/session/log-out', 'fetch', 'logout'], ['/rest/saveLoginIp', 'xhr', 'save'], ['/api/cart?action=delete&id=3', 'fetch', 'delete'], ['/api/users/1?reset', 'fetch', 'reset'], ['/cart/addItem/5', 'document', 'add']]) {
    const d = decide(url, type);
    assert.equal(d.allowed, false, url);
    assert.equal(d.reason, 'get-suspected-state-change', url);
    assert.equal(d.action, action, url);
  }
  // A declared read wins over the URL heuristic: the owner stated it is a read.
  assert.equal(getOperationDecision({method: 'GET', url: ORIGIN + '/api/reset-reasons', resourceType: 'fetch'}, {allowedOrigin: ORIGIN, declaredReads: parseDeclaredReads({declaredReads: [{method: 'GET', path: '/api/reset-reasons', reason: 'lookup table'}]})}).semantics, 'declared-read');
  // The start URL the operator chose is opened even if it names an action.
  assert.equal(getOperationDecision({method: 'GET', url: ORIGIN + '/account/confirm', resourceType: 'document'}, {allowedOrigin: ORIGIN, startUrl: ORIGIN + '/account/confirm'}).semantics, 'navigation');
});

test('action names are matched as whole words, not inside other words or in search terms', () => {
  for (const url of ['/api/orders/confirmed', '/api/addresses', '/api/settings', '/rest/user/whoami', '/rest/products/search?q=delete', '/api/Products/1', '/rest/basket/1', '/blog/how-to-save-money-post']) {
    assert.equal(mutatingActionIn(ORIGIN + url) === null || url.startsWith('/blog'), true, url);
  }
  assert.equal(mutatingActionIn(ORIGIN + '/rest/products/search?q=delete'), null);
  assert.equal(mutatingActionIn(ORIGIN + '/api/addresses'), null);
  assert.equal(mutatingActionIn(ORIGIN + '/api/orders/confirmed'), null);
});

test('the method rules are unchanged: evaluateRequest still lets GET past the write rules', () => {
  assert.deepEqual(evaluateRequest({method: 'GET', url: ORIGIN + '/logout'}, {allowedOrigin: ORIGIN}), {allowed: true, reason: 'safe-method'});
  assert.equal(evaluateRequest({method: 'POST', url: ORIGIN + '/api/catalog'}, {allowedOrigin: ORIGIN}).reason, 'write-not-allowlisted');
});

test('declaredReads parsing: GET only, absolute paths, a reason; files without it parse to []', async () => {
  assert.deepEqual(parseDeclaredReads({entries: []}), []);
  assert.equal(declaredReads.length, 2);
  for (const bad of [{method: 'POST', path: '/a', reason: 'r'}, {method: 'GET', path: 'a', reason: 'r'}, {method: 'GET', path: '/a/../b', reason: 'r'}, {method: 'GET', path: '/a;b', reason: 'r'}, {method: 'GET', path: '/a'}]) {
    assert.throws(() => parseDeclaredReads({declaredReads: [bad]}), /declaredReads entry 0/);
  }
  assert.deepEqual((await readWritePolicy(null)).declaredReads, []);
});
