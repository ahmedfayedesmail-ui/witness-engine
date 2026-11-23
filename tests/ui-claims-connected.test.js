import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateContracts } from '../src/contracts.js';
import { semanticStatus } from '../src/behavior.js';
import { detectBehaviorInvariants } from '../src/invariants.js';
import { detectContradictions, mergeOverlappingFindings, relatedFailedRequests } from '../src/contradictions.js';
import { detectPageIssues } from '../src/detectors.js';
import { refinedPageState } from '../src/exploration.js';
import { evaluateBusinessTruthObservation } from '../src/business-truth.js';
import { buildRegressionSnapshot, compareRegressionRuns } from '../src/regression-memory.js';
import { negationOfMatch } from '../src/ui-claims.js';

const PAGE = 'https://shop.example.test/checkout';
const FAILED_WRITE = [{ method: 'POST', url: 'https://shop.example.test/api/pay', status: 500, resourceType: 'fetch' }];

test('payment contract uses the negation-aware claim reading', () => {
  const contract = { id: 'truth.no-payment-success-on-error', severity: 'high', type: 'no-success-on-network-error', when: { pathPattern: '/checkout' } };
  const fires = (text, network = FAILED_WRITE) => evaluateContracts({ contracts: [contract], page: { url: PAGE, text }, network }).length;
  for (const text of ['Payment unsuccessful', 'Not saved. Please retry.', 'Upload was not completed', 'Invoice unpaid', 'Payment failed', 'Saved, but the upload failed']) {
    assert.equal(fires(text), 0, `"${text}"`);
  }
  for (const text of ['Payment successful', 'Order paid', 'Thank you for your order', 'Order updated']) assert.equal(fires(text), 1, `"${text}"`);
  const [finding] = evaluateContracts({ contracts: [contract], page: { url: PAGE, text: 'Payment successful' }, network: FAILED_WRITE });
  assert.equal(finding.confidence, 'confirmed');
  assert.equal(finding.evidence.uiClaim.kind, 'success');
  assert.equal(fires('Payment successful', []), 0);
});

test('only failed requests that can bear on the action count', () => {
  const network = [
    { method: 'GET', url: 'https://analytics.vendor.test/collect', status: 404, resourceType: 'fetch' },
    { method: 'GET', url: 'https://shop.example.test/logo.png', status: 404, resourceType: 'image' },
    { method: 'GET', url: 'https://api.example.test/order/42', status: 500, resourceType: 'fetch' },
    { method: 'POST', url: 'https://payments.vendor.test/charge', status: 402, resourceType: 'fetch' },
    { method: 'GET', url: '/api/order/42', status: null, error: 'net::ERR_FAILED', resourceType: 'xhr' },
    { method: 'GET', url: 'https://shop.example.test/api/ok', status: 200, resourceType: 'fetch' }
  ];
  // api.example.test is a sibling of shop.example.test, not the same host or a subdomain of it: without
  // Sec-Fetch-Site it is not assumed related (the old last-two-labels rule also related any two github.io sites).
  assert.deepEqual(relatedFailedRequests(network, PAGE).map(r => r.url), ['https://payments.vendor.test/charge', '/api/order/42']);
  // The browser's Sec-Fetch-Site, when recorded, decides for reads.
  assert.equal(relatedFailedRequests([{ ...network[2], fetchSite: 'same-site' }], PAGE).length, 1);
  assert.equal(relatedFailedRequests([{ method: 'GET', url: 'https://shop.example.test/api/x', status: 500, fetchSite: 'cross-site' }], PAGE).length, 0);
  // Same host and subdomains are related; hosts that only share a public suffix are not.
  assert.equal(relatedFailedRequests([{ method: 'GET', url: 'https://api.shop.example.test/x', status: 500 }], PAGE).length, 1);
  assert.equal(relatedFailedRequests([{ method: 'GET', url: 'https://other.github.io/x', status: 500 }], 'https://mine.github.io/app').length, 0);
  assert.equal(relatedFailedRequests([{ method: 'GET', url: 'https://www.shop.example.test/x', status: 500 }], PAGE).length, 1);
  // Without a page URL every non-static failure counts, as before.
  assert.equal(relatedFailedRequests(network.slice(0, 1), null).length, 1);
  assert.equal(relatedFailedRequests([{ method: 'GET', url: 'http://127.0.0.1:9/api', status: 500 }], 'http://127.0.0.1:9/checkout').length, 1);
});

test('a failed third-party read does not confirm a contradiction, a failed first-party request still does', () => {
  const transition = (network) => detectContradictions({
    before: { url: PAGE, text: 'Ready', textHash: '1' },
    after: { url: PAGE, text: 'Payment successful', textHash: '2' },
    network
  }).map(f => f.code);
  assert.deepEqual(transition([{ method: 'GET', url: 'https://analytics.vendor.test/collect', status: 404, resourceType: 'fetch' }]), []);
  assert.deepEqual(transition(FAILED_WRITE), ['CONTRADICTION-001']);
  // TRUTH-003: an unrelated failure no longer explains away a visible error.
  const truth = detectPageIssues({ url: PAGE, state: 'error', text: 'Payment failed', failedRequests: [{ method: 'GET', url: 'https://cdn.vendor.test/font.woff2', status: 404, resourceType: 'font' }] });
  assert.equal(truth.filter(f => f.code === 'TRUTH-003').length, 1);
});

test('semantic status reads negation, so TRUTH-001 and TRUTH-002 do too', () => {
  const state = (text) => semanticStatus({ text }).state;
  assert.equal(state('Payment unsuccessful'), 'error');
  assert.equal(state('Not saved. Please retry.'), 'error');
  assert.equal(state('No errors found'), 'neutral');
  assert.equal(state('Payment successful'), 'success');
  assert.equal(state('Welcome back'), 'success');
  assert.equal(state('Page not found'), 'notFound');
  assert.equal(state('Access denied'), 'forbidden');

  const invariants = (text, network) => detectBehaviorInvariants({ page: PAGE, action: { text: 'Continue' }, before: { url: PAGE, text: 'Ready', textHash: '1' }, after: { url: PAGE, text, textHash: '2' }, network }).map(f => f.code);
  assert.ok(invariants('Payment successful', FAILED_WRITE).includes('TRUTH-001'));
  assert.equal(invariants('Payment unsuccessful', FAILED_WRITE).includes('TRUTH-001'), false);
  assert.equal(invariants('Payment successful', [{ method: 'GET', url: 'https://ads.vendor.test/x', status: 404, resourceType: 'fetch' }]).includes('TRUTH-001'), false);
  const ok = [{ method: 'GET', url: 'https://shop.example.test/api/ok', status: 200, resourceType: 'fetch' }];
  assert.equal(invariants('No errors found', ok).includes('TRUTH-002'), false);
  assert.ok(invariants('Payment failed', ok).includes('TRUTH-002'));
});

test('CONTRADICTION-001 and TRUTH-001 for the same occurrence are counted once', () => {
  const before = { url: PAGE, text: 'Ready', textHash: '1' };
  const after = { url: PAGE, text: 'Payment successful', textHash: '2' };
  const contradictions = detectContradictions({ before, after, network: FAILED_WRITE });
  const invariants = detectBehaviorInvariants({ page: PAGE, before, after, action: { text: 'Continue' }, network: FAILED_WRITE });
  assert.ok(invariants.some(f => f.code === 'TRUTH-001'));
  const merged = mergeOverlappingFindings(contradictions, invariants);
  assert.equal(merged.filter(f => f.code === 'TRUTH-001').length, 0);
  const primary = merged.find(f => f.code === 'CONTRADICTION-001');
  assert.deepEqual(primary.evidence.alsoMatched, ['TRUTH-001']);
  // TRUTH-001 on its own is kept.
  const alone = mergeOverlappingFindings([], invariants);
  assert.equal(alone.filter(f => f.code === 'TRUTH-001').length, 1);
});

test('page labels are re-read with negation, access labels are kept', () => {
  assert.equal(refinedPageState('error', 'No errors found'), 'neutral');
  assert.equal(refinedPageState('error', 'Saved with no errors'), 'success');
  assert.equal(refinedPageState('error', 'Payment failed'), 'error');
  assert.equal(refinedPageState('success', 'Payment unsuccessful'), 'error');
  assert.equal(refinedPageState('success', 'Payment successful'), 'success');
  assert.equal(refinedPageState('neutral', 'Unable to process your request'), 'error');
  assert.equal(refinedPageState('neutral', 'Order summary'), 'neutral');
  assert.equal(refinedPageState('forbidden', 'Access denied. No errors.'), 'forbidden');
  assert.equal(refinedPageState('not-found', 'Page not found'), 'not-found');
  // A cue past the 5000-character cap keeps the in-page label.
  assert.equal(refinedPageState('error', 'x '.repeat(2500)), 'error');
  assert.equal(refinedPageState('success', undefined), 'success');
});

const btCheck = (browser) => ({ id: 'order', when: { pathPattern: '/checkout' }, browser, api: { path: '/api/order/42', expectStatus: 200 }, state: { assertions: [{ path: 'status', equals: 'paid' }] } });
const btApi = (status) => ({ url: 'https://shop.example.test/api/order/42', status: 200, contentType: 'application/json', bodyHash: 'x', jsonValid: true, json: { status } });
const btRun = (browserCheck, text, status = 'pending') => evaluateBusinessTruthObservation(btCheck(browserCheck), { browser: { url: PAGE, text }, api: btApi(status) });

test('business truth does not confirm a negated claim', () => {
  for (const [browser, text] of [
    [{ successPattern: 'success' }, 'Payment unsuccessful'],
    [{ successPattern: 'completed' }, 'Your payment was not completed'],
    [{ successPattern: 'saved' }, 'Not saved. Please retry.'],
    [{ mustContain: ['saved'] }, 'Changes could not be saved'],
    [{ successPattern: 'paid' }, 'Invoice unpaid']
  ]) {
    const out = btRun(browser, text);
    assert.equal(out.verdict, 'INCONCLUSIVE', `"${text}"`);
    assert.equal(out.inconclusiveReason, 'browser_claim_negated', `"${text}"`);
    assert.equal(out.finding, null);
    assert.ok(out.observation.browser.claimNegatedBy);
    // A negated claim cannot pass as CONSISTENT either.
    assert.equal(btRun(browser, text, 'paid').verdict, 'INCONCLUSIVE', `"${text}" with paid state`);
  }
  assert.equal(btRun({ successPattern: 'payment successful' }, 'Payment successful').verdict, 'CONTRADICTION');
  assert.equal(btRun({ successPattern: 'payment successful' }, 'Payment successful', 'paid').verdict, 'CONSISTENT');
  assert.equal(btRun({ mustContain: ['saved'] }, 'Order saved').verdict, 'CONTRADICTION');
  // A pattern that does not match the negated sentence at all is simply not observed.
  assert.equal(btRun({ successPattern: 'payment completed' }, 'Your payment was not completed').inconclusiveReason, 'browser_claim_not_observed');
  // A match inside an unrelated word is not negated by a prefix it does not have.
  assert.equal(negationOfMatch('Payment successful', 'Payment '.length), null);
  assert.equal(negationOfMatch('Payment unsuccessful', 'Payment un'.length), 'un');
});

test('regression memory keeps different checks on one page apart and reads older snapshots', () => {
  const finding = (checkId) => ({ code: 'BUSINESS-TRUTH-001', severity: 'high', page: PAGE, persona: 'guest', evidence: { checkId, action: { selector: '#pay' } } });
  const run = (runId, findings) => buildRegressionSnapshot({ runId, authorization: { origin: 'https://shop.example.test' }, pages: [], findings });
  const previous = run('old', [finding('order-status')]);
  const current = run('new', [finding('order-status'), finding('order-payment')]);
  assert.equal(current.findings.length, 2);
  const diff = compareRegressionRuns(previous, current);
  assert.equal(diff.newFindings.length, 1);
  assert.match(diff.newFindings[0], /^BUSINESS-TRUTH-001\|https:\/\/shop\.example\.test\/checkout\|guest\|[0-9a-f]{16}$/);
  assert.deepEqual(diff.resolvedFindings, []);
  // A snapshot saved before findings had an identity is compared by code, page and persona.
  const legacy = { ...previous, findings: previous.findings.map(({ identity, ...rest }) => rest) };
  const legacyDiff = compareRegressionRuns(legacy, current);
  assert.deepEqual(legacyDiff.newFindings, []);
  assert.deepEqual(legacyDiff.resolvedFindings, []);
});
