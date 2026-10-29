import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequestTracker, waitForReadiness } from '../src/readiness.js';
import { claimExpectations, evaluateBusinessTruthObservation } from '../src/business-truth.js';

// A fake page on a fake clock: text(at) gives the page text at a time, waitForTimeout advances the clock.
function fakePage(text) {
  let t = 0;
  return {now: () => t, page: {waitForTimeout: async (ms) => { t += ms; }}, read: async () => text(t)};
}
const expect = (id, word) => ({id, met: (s) => s.includes(word)});

test('delayed rendering: waits until the claim appears, then reports ready', async () => {
  const f = fakePage((t) => (t < 1200 ? 'Loading' : 'Green tea 2.50'));
  const r = await waitForReadiness(f.page, {now: f.now, read: f.read, expectations: [expect('tea', 'Green tea')]});
  assert.equal(r.status, 'ready');
  assert.equal(r.basis, 'expectations-met');
  assert.ok(r.elapsedMs >= 1200 && r.elapsedMs < 1400, String(r.elapsedMs));
  assert.deepEqual(r.expectations, {met: ['tea'], unmet: []});
});

test('no expectations: a stable, quiet page is ready after the quiet period', async () => {
  const f = fakePage(() => 'About us');
  const r = await waitForReadiness(f.page, {now: f.now, read: f.read});
  assert.equal(r.status, 'ready');
  assert.equal(r.basis, 'settled');
  assert.ok(r.elapsedMs >= 500 && r.elapsedMs < 700, String(r.elapsedMs));
});

test('timeout: a page that never stops changing is incomplete, not a missing claim', async () => {
  const f = fakePage((t) => 'clock ' + t);
  const r = await waitForReadiness(f.page, {now: f.now, read: f.read, timeoutMs: 2000, expectations: [expect('tea', 'Green tea')]});
  assert.equal(r.status, 'incomplete');
  assert.equal(r.basis, 'still-changing');
  assert.ok(r.elapsedMs >= 2000 && r.elapsedMs < 2200);
  assert.deepEqual(r.expectations.unmet, ['tea']);
});

test('absent claim: stable text without the claim settles only after the longer absence period', async () => {
  const f = fakePage(() => 'All Products 0 of 0');
  const r = await waitForReadiness(f.page, {now: f.now, read: f.read, expectations: [expect('tea', 'Green tea')]});
  assert.equal(r.status, 'ready');
  assert.equal(r.basis, 'settled');
  assert.ok(r.elapsedMs >= 1500, String(r.elapsedMs));
  assert.deepEqual(r.expectations.unmet, ['tea']);
});

test('requests in flight hold readiness back; a long-lived request (long polling) stops counting', async () => {
  let t = 0;
  const handlers = {};
  const page = {on: (e, fn) => { handlers[e] = fn; }, waitForTimeout: async (ms) => { t += ms; }};
  const tracker = createRequestTracker(page, {now: () => t});
  const req = (url) => ({method: () => 'GET', url: () => url, resourceType: () => 'xhr'});
  const poll = req('/socket.io/?transport=polling');
  handlers.request(poll);
  const r = await waitForReadiness(page, {now: () => t, read: async () => 'Shop', tracker, timeoutMs: 6000});
  assert.equal(r.status, 'ready');
  assert.ok(r.elapsedMs >= 2000, 'the open poll held readiness back until it counted as long: ' + r.elapsedMs);
  assert.deepEqual(r.inFlight, {short: 0, long: 1});
  const done = req('/api/catalog');
  handlers.request(done);
  assert.equal(tracker.inFlight(t).short, 1);
  handlers.response({request: () => done});
  handlers.requestfinished(done);
  assert.equal(tracker.inFlight(t).short, 0);
  // Images and other static loads are not tracked.
  handlers.request({method: () => 'GET', url: () => '/a.png', resourceType: () => 'image'});
  assert.equal(tracker.inFlight(t).short, 0);
});

const check = {id: 'tea', when: {pathPattern: '^/shop$'}, browser: {mustContain: ['Green tea']}, api: {path: '/api/p/1', expectStatus: 200}, state: {assertions: [{path: 'name', equals: 'Green tea'}]}};
const api = {url: 'http://127.0.0.1/api/p/1', status: 200, jsonValid: true, json: {name: 'Green tea'}};

test('incomplete evidence: a claim not seen on a page that never became ready is browser_not_ready', () => {
  const notReady = evaluateBusinessTruthObservation(check, {browser: {url: 'http://127.0.0.1/shop', text: 'clock 12'}, api, readiness: {status: 'incomplete', basis: 'still-changing', elapsedMs: 6000}});
  assert.equal(notReady.verdict, 'INCONCLUSIVE');
  assert.equal(notReady.inconclusiveReason, 'browser_not_ready');
  assert.equal(notReady.observation.browser.readiness.status, 'incomplete');
  const settled = evaluateBusinessTruthObservation(check, {browser: {url: 'http://127.0.0.1/shop', text: 'All Products'}, api, readiness: {status: 'ready', basis: 'settled', elapsedMs: 1500}});
  assert.equal(settled.inconclusiveReason, 'browser_claim_not_observed');
  // Without a readiness record the previous behaviour is unchanged.
  assert.equal(evaluateBusinessTruthObservation(check, {browser: {url: 'http://127.0.0.1/shop', text: 'x'}, api}).inconclusiveReason, 'browser_claim_not_observed');
  // A claim that is visible is evaluated normally even if readiness timed out.
  assert.equal(evaluateBusinessTruthObservation(check, {browser: {url: 'http://127.0.0.1/shop', text: 'Green tea'}, api, readiness: {status: 'incomplete'}}).verdict, 'CONSISTENT');
});

test('claimExpectations: only the checks that apply to this page, read the way the check reads them', () => {
  const action = {...check, id: 'paid', when: {pathPattern: '^/shop$', actionTextPattern: 'pay'}, browser: {successPattern: 'payment (successful|done)'}};
  const at = claimExpectations([check, action], {url: 'http://127.0.0.1/shop'});
  assert.deepEqual(at.map(e => e.id), ['tea']);
  assert.equal(at[0].met('GREEN TEA 2.50'), true);
  assert.deepEqual(claimExpectations([check], {url: 'http://127.0.0.1/other'}), []);
  const afterPay = claimExpectations([check, action], {url: 'http://127.0.0.1/shop', action: {text: 'Pay now'}});
  assert.deepEqual(afterPay.map(e => e.id), ['tea', 'paid']);
  assert.equal(afterPay[1].met('Payment done'), true);
});
