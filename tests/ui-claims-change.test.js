import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyUiChange, classifyUiClaim } from '../src/ui-claims.js';
import { detectContradictions, mergeOverlappingFindings } from '../src/contradictions.js';
import { detectBehaviorInvariants } from '../src/invariants.js';
import { evaluateContracts } from '../src/contracts.js';
import { evaluateReleaseGate } from '../src/release-gate.js';

const PAGE = 'https://shop.example.test/checkout';
const FAILED_WRITE = [{ method: 'POST', url: 'https://shop.example.test/api/pay', status: 500, resourceType: 'fetch' }];
// Static page chrome that is identical before and after the action.
const HEADER = 'Shop Account Saved items';
const FOOTER = 'Help Report an error Privacy';
const page = (status) => `${HEADER} ${status} ${FOOTER}`;
const change = (before, after) => classifyUiChange(page(before), page(after)).kind;

test('static header and footer text does not decide what an action changed', () => {
  // Labelled by meaning of the changed text only.
  assert.equal(change('Ready', 'Payment successful'), 'success');
  assert.equal(change('Ready', 'Payment failed'), 'error');
  assert.equal(change('Ready', 'Order summary'), 'neutral');
  assert.equal(change('Ready', 'Saved, but the receipt could not be sent'), 'mixed');
  assert.equal(change('Ready', 'Upload was not completed'), 'error');
  // A negation added or removed around an unchanged word changes its meaning.
  assert.equal(change('Upload completed', 'Upload not completed'), 'error');
  assert.equal(change('Not saved.', 'Saved.'), 'success');
  // A message that was already on the page is not the action's outcome.
  assert.equal(change('Payment successful Items: 1', 'Payment successful Items: 2'), 'neutral');
  // The whole page is read when there is nothing to compare.
  const whole = classifyUiChange(undefined, page('Order summary'));
  assert.equal(whole.scope, 'page');
  assert.equal(whole.kind, 'success'); // "Saved items" in the header, read whole
  assert.equal(classifyUiChange(page('Ready'), page('Order summary')).scope, 'change');
});

test('informational wording is not an outcome, actual outcomes still are', () => {
  for (const text of [
    'Declined payments are retried nightly', 'Error codes are listed in our FAQ', 'If your upload failed, try again',
    'Contact us if a payment failed', 'Report an error', 'Learn how to fix failed payments', 'When a sync failed, we retry it'
  ]) assert.equal(classifyUiClaim(text).kind, 'neutral', `"${text}"`);
  for (const text of [
    'Card declined', 'Your card was declined', 'Payment failed', 'Upload failed and can be retried',
    'Error: session timed out', 'Invalid card number', 'Something went wrong'
  ]) assert.equal(classifyUiClaim(text).kind, 'error', `"${text}"`);
  // The cue record says why a cue did not count.
  assert.equal(classifyUiClaim('Declined payments are retried').cues[0].informational, 'are');
  // Ambiguous wording with no cue stays neutral rather than guessed.
  for (const text of ['Approval pending', 'Processing your request']) assert.equal(classifyUiClaim(text).kind, 'neutral');
  assert.equal(classifyUiClaim('Order confirmed').kind, 'success');
  assert.equal(classifyUiClaim('Email unconfirmed').kind, 'error');
});

test('a footer "Report an error" link no longer decides a critical checkout verdict', () => {
  const before = { url: PAGE, text: page('Ready'), textHash: '1' };
  const after = { url: PAGE, text: page('Payment successful'), textHash: '2' };
  const codes = detectContradictions({ before, after, network: FAILED_WRITE }).map(f => f.code);
  assert.deepEqual(codes, ['CONTRADICTION-001']);
  // The same page with an unrelated, static "Saved items" header does not invent a success claim.
  const neutral = detectContradictions({ before, after: { ...after, text: page('Order summary') }, network: FAILED_WRITE });
  assert.deepEqual(neutral.map(f => [f.code, f.confidence]), [['CONTRADICTION-002', 'observed']]);
});

test('the payment contract and CONTRADICTION-001 for one occurrence are counted once', () => {
  const before = { url: PAGE, text: 'Ready', textHash: '1' };
  const after = { url: PAGE, text: 'Payment successful', textHash: '2' };
  const action = { text: 'Continue' };
  const payment = { id: 'truth.no-payment-success-on-error', severity: 'critical', type: 'no-success-on-network-error', when: { pathPattern: '/checkout' } };
  const locale = { id: 'locale', severity: 'low', type: 'visible-text', mustNotContain: ['lorem'], when: { pathPattern: '/checkout' } };
  const contradictions = detectContradictions({ before, after, network: FAILED_WRITE });
  const invariants = detectBehaviorInvariants({ page: PAGE, before, after, action, network: FAILED_WRITE });
  const contracts = evaluateContracts({ contracts: [payment, locale], page: { url: PAGE, text: 'Payment successful lorem' }, after: { ...after, text: 'Payment successful lorem' }, before, network: FAILED_WRITE });
  assert.deepEqual(contracts.map(f => f.code).sort(), ['CONTRACT-LOCALE', 'CONTRACT-TRUTH-NO-PAYMENT-SUCCESS-ON-ERROR']);
  const merged = mergeOverlappingFindings(contradictions, invariants, contracts);
  // The distinct visible-text violation stays; the payment contract is recorded on CONTRADICTION-001.
  assert.deepEqual(merged.map(f => f.code).sort(), ['CONTRACT-LOCALE', 'CONTRADICTION-001']);
  const primary = merged.find(f => f.code === 'CONTRADICTION-001');
  assert.deepEqual(primary.evidence.alsoMatched, ['TRUTH-001']);
  assert.deepEqual(primary.evidence.alsoViolates, [{ code: 'CONTRACT-TRUTH-NO-PAYMENT-SUCCESS-ON-ERROR', contractId: payment.id, severity: 'critical' }]);
  // The occurrence blocks as strongly as its strictest policy.
  assert.equal(primary.severity, 'critical');
  // Without CONTRADICTION-001 (no before/after transition), the contract finding stands on its own.
  assert.equal(mergeOverlappingFindings([], [], contracts).length, 2);
  // The release gate sees one confirmed logic contradiction, as before the merge.
  const gate = evaluateReleaseGate({ findings: merged.map(f => ({ ...f, page: PAGE })) });
  assert.equal(gate.status, 'FAIL');
  assert.equal(gate.metrics.logicConfirmed, 1);
});

test('a code folded into CONTRADICTION-001 is not reported as resolved against an older run', async () => {
  const { compareToBaseline } = await import('../src/baseline.js');
  const { buildRegressionSnapshot, compareRegressionRuns } = await import('../src/regression-memory.js');
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const action = { selector: '#pay', text: 'Pay' };
  const contract = { code: 'CONTRACT-PAY', severity: 'high', page: PAGE, persona: 'guest', confidence: 'confirmed', evidence: { contractId: 'pay', action } };
  const truth = { code: 'TRUTH-001', severity: 'high', page: PAGE, persona: 'guest', confidence: 'confirmed', evidence: { action } };
  const primary = { code: 'CONTRADICTION-001', severity: 'high', page: PAGE, persona: 'guest', confidence: 'confirmed', evidence: { action } };
  const merged = { ...primary, evidence: { action, alsoMatched: ['TRUTH-001'], alsoViolates: [{ code: 'CONTRACT-PAY', contractId: 'pay', severity: 'high' }] } };
  // Older run: the same occurrence as three separate findings.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-alias-'));
  try {
    const file = path.join(dir, 'baseline.json');
    await fs.writeFile(file, JSON.stringify({ runId: 'old', findings: [primary, truth, contract] }));
    const diff = await compareToBaseline({ runId: 'new', findings: [merged] }, file);
    assert.deepEqual(diff.changes.resolvedFindings, []);
    assert.deepEqual(diff.changes.newFindings, []);
    // A genuinely fixed occurrence is still resolved.
    assert.equal((await compareToBaseline({ runId: 'new', findings: [] }, file)).changes.resolvedFindings.length, 3);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
  const run = (runId, findings) => buildRegressionSnapshot({ runId, authorization: { origin: 'https://shop.example.test' }, pages: [], findings });
  const rdiff = compareRegressionRuns(run('old', [primary, truth, contract]), run('new', [merged]));
  assert.deepEqual(rdiff.resolvedFindings, []);
  assert.deepEqual(rdiff.newFindings, []);
  // Snapshots without identities (older format) are still read, by code, page and persona.
  const legacy = run('old', [primary, contract]);
  legacy.findings = legacy.findings.map(({ identity, ...rest }) => rest);
  assert.deepEqual(compareRegressionRuns(legacy, run('new', [merged])).resolvedFindings, []);
});
