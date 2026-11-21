import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateBusinessTruthObservation, loadBusinessTruthContractsObject } from '../src/business-truth.js';
import { classifyObservation } from '../src/outcomes.js';

const load = (check) => loadBusinessTruthContractsObject({schema: 'witness-business-truth.v1', checks: [check]})[0];
// The page shows a price next to the product name; the contract names neither the shown nor the stored value.
const priceCheck = (assertion = {}) => load({id: 'price', when: {pathPattern: '^/$'}, browser: {successPattern: "Apple Juice\\s+(?<price>[\\d.,' ]*\\d)"},
  api: {method: 'GET', path: '/api/Products/1'}, state: {assertions: [{path: 'data.price', equalsClaim: 'price', ...assertion}]}});
const run = (text, price, assertion) => evaluateBusinessTruthObservation(priceCheck(assertion), {browser: {url: 'https://shop.test/', text, persona: 'guest'},
  api: {url: 'https://shop.test/api/Products/1', status: 200, jsonValid: true, json: {data: {price}}}});
const verdict = (o) => [o.verdict, o.inconclusiveReason || null];

test('equalsClaim: a price the page shows that the state does not have is a contradiction', () => {
  const wrong = run('Apple Juice 0.49 Apple Pomace 0.89', 1.99);
  assert.deepEqual(verdict(wrong), ['CONTRADICTION', null]);
  assert.deepEqual(wrong.assertionResults[0].expected, {equalsClaim: 'price', shown: 0.49});
  assert.equal(classifyObservation(wrong.observation).explanation, 'The page showed the declared claim, but the authorized read-only state observation showed data.price was 1.99 (the page showed 0.49).');
  assert.deepEqual(verdict(run('Apple Juice 1.99', 1.99)), ['CONSISTENT', null]);
  // Compared at the precision shown: binary noise is not a difference; a value that does not round to it is.
  assert.deepEqual(verdict(run('Apple Juice 0.30', 0.1 + 0.2)), ['CONSISTENT', null]);
  assert.deepEqual(verdict(run('Apple Juice 1.99', 1.996)), ['CONTRADICTION', null]);
  assert.deepEqual(verdict(run('Apple Pomace 0.89', 1.99)), ['INCONCLUSIVE', 'browser_claim_not_observed']);
});

test('equalsClaim: number formats are declared, never guessed, and anything not comparable decides nothing', () => {
  assert.deepEqual(verdict(run('Apple Juice 1,234.50', 1234.5)), ['INCONCLUSIVE', 'claim_value_not_numeric']);
  assert.deepEqual(verdict(run('Apple Juice 1,99', 1.99)), ['INCONCLUSIVE', 'claim_value_not_numeric']);
  assert.deepEqual(verdict(run('Apple Juice 1,234.50', 1234.5, {claimFormat: {thousands: ','}})), ['CONSISTENT', null]);
  assert.deepEqual(verdict(run('Apple Juice 1.234,50', 1234.5, {claimFormat: {decimal: ',', thousands: '.'}})), ['CONSISTENT', null]);
  assert.deepEqual(verdict(run('Apple Juice 1.99', 199, {claimFormat: {minorUnits: 2}})), ['CONSISTENT', null]);
  assert.deepEqual(verdict(run('Apple Juice 1.99', 205, {claimFormat: {minorUnits: 2}})), ['CONTRADICTION', null]);
  assert.deepEqual(verdict(run('Apple Juice 0.49 in the window; in the cart Apple Juice 1.99', 1.99)), ['INCONCLUSIVE', 'claim_value_ambiguous']);
  assert.deepEqual(verdict(run('Apple Juice 1.99', 'n/a')), ['INCONCLUSIVE', 'state_value_not_numeric']);
  assert.deepEqual(verdict(run('Apple Juice 1.99', '1.99')), ['CONSISTENT', null]);
});

test('equalsClaim: the contract is checked when it is loaded', () => {
  assert.throws(() => priceCheck({equals: 1.99}), /equalsClaim or equals/);
  assert.throws(() => priceCheck({claimFormat: {decimal: ',', thousands: ','}}), /thousands/);
  assert.throws(() => priceCheck({claimFormat: {minorUnits: 9}}), /minorUnits/);
  assert.throws(() => load({id: 'x', browser: {successPattern: 'Total (\\d+)'}, api: {path: '/api/t'}, state: {assertions: [{path: 'total', equalsClaim: 'total'}]}}), /must name a group/);
});
