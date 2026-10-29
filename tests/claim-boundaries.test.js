import test from 'node:test';
import assert from 'node:assert/strict';
import { negationOfMatch, withLineBreaks } from '../src/ui-claims.js';
import { evaluateBusinessTruthObservation } from '../src/business-truth.js';
import { InterventionLedger } from '../src/interventions.js';

// The page text recorded in the 2026-10-29 Juice Shop fault run (flat, as snapshotPage stores it). The cart
// count "0" is in the toolbar; the product card starts on the next rendered line.
const FLAT = 'menu search search close shopping_cart 0 language Apple Juice (1000ml) 0.49¤ add_shopping_cart ADD_BASKET Apple Pomace 0.89¤';
const breaksAt = (text, ...before) => before.map(word => text.indexOf(word) - 1);
const LINES = breaksAt(FLAT, 'search search', 'close', 'shopping_cart', 'language', 'Apple Juice', '0.49', 'add_shopping_cart', 'ADD_BASKET', 'Apple Pomace', '0.89');

const priceCheck = (pattern, price) => ({
  id: 'price', when: {pathPattern: '^/$'}, browser: {successPattern: pattern},
  api: {method: 'GET', path: '/api/Products/1', expectStatus: 200},
  state: {assertions: [{path: 'data.name', equals: 'Apple Juice (1000ml)'}, {path: 'data.price', equals: price}]}
});
const stored = {url: 'http://127.0.0.1:3100/api/Products/1', status: 200, jsonValid: true, json: {data: {name: 'Apple Juice (1000ml)', price: 1.99}}};
const run = (check, lineBreaks) => evaluateBusinessTruthObservation(check, {browser: {url: 'http://127.0.0.1:3100/#/', text: FLAT, lineBreaks}, api: stored, readiness: {status: 'ready'}});

test('withLineBreaks keeps offsets and only turns spaces into breaks', () => {
  const lined = withLineBreaks(FLAT, LINES);
  assert.equal(lined.length, FLAT.length);
  assert.equal(lined.replace(/\n/g, ' '), FLAT);
  assert.equal(withLineBreaks(FLAT, [0, 3, 9999, -1, 1.5]), FLAT, 'offsets that are not spaces are ignored');
  assert.equal(withLineBreaks(FLAT, undefined), FLAT);
});

test('a negation word on another rendered line does not negate a claim', () => {
  const at = FLAT.indexOf('Apple Juice');
  assert.equal(negationOfMatch(FLAT, at), '0', 'flat text: the toolbar count reads as a negation (the recorded defect)');
  assert.equal(negationOfMatch(withLineBreaks(FLAT, LINES), at), null);
  // On the same line a negation still counts.
  const sameLine = 'shopping_cart 0\nPayment was not completed';
  assert.equal(negationOfMatch(sameLine, sameLine.indexOf('completed')), 'not');
});

test('the Juice Shop fault: UI price 0.49 vs stored 1.99 is a contradiction once lines are kept apart', () => {
  const fault = run(priceCheck('Apple Juice \\(1000ml\\) 0\\.49', 0.49), LINES);
  assert.equal(fault.verdict, 'CONTRADICTION');
  assert.equal(fault.finding?.code, 'BUSINESS-TRUTH-001');
  assert.deepEqual(fault.assertionResults.map(a => [a.path, a.ok, a.observed]), [['data.name', true, 'Apple Juice (1000ml)'], ['data.price', false, 1.99]]);
  // Without line information (records written before this change) the result is unchanged: still inconclusive.
  const old = run(priceCheck('Apple Juice \\(1000ml\\) 0\\.49', 0.49), undefined);
  assert.equal(old.verdict, 'INCONCLUSIVE');
  assert.equal(old.inconclusiveReason, 'browser_claim_negated');
  // The truth criteria are unchanged: the claim the page does not show is still not observed, and a claim
  // that agrees with the stored state is consistent, not contradicted.
  assert.equal(run(priceCheck('Apple Juice \\(1000ml\\) 1\\.99', 1.99), LINES).inconclusiveReason, 'browser_claim_not_observed');
  const pomace = evaluateBusinessTruthObservation({...priceCheck('Apple Pomace 0\\.89', 0.89), api: {method: 'GET', path: '/api/Products/24', expectStatus: 200}, state: {assertions: [{path: 'data.price', equals: 0.89}]}},
    {browser: {url: 'http://127.0.0.1:3100/#/', text: FLAT, lineBreaks: LINES}, api: {...stored, json: {data: {name: 'Apple Pomace', price: 0.89}}}});
  assert.equal(pomace.verdict, 'CONSISTENT');
});

test('the ledger answers whether WITNESS blocked a request to an exact URL', () => {
  const ledger = new InterventionLedger();
  ledger.record({kind: 'blocked', method: 'GET', url: 'http://127.0.0.1:3100/rest/admin/application-version', reason: 'read-not-declared'});
  ledger.record({kind: 'observation', method: 'GET', url: 'http://127.0.0.1:3100/api/Products/1', reason: 'business-truth-read'});
  assert.equal(ledger.blockedUrl('http://127.0.0.1:3100/rest/admin/application-version'), true);
  // A read WITNESS made itself, a different query, or another path is not a blocked request.
  assert.equal(ledger.blockedUrl('http://127.0.0.1:3100/api/Products/1'), false);
  assert.equal(ledger.blockedUrl('http://127.0.0.1:3100/rest/admin/application-version?x=1'), false);
  assert.equal(ledger.blockedUrl(''), false);
});
