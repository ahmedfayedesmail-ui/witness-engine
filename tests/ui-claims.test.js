import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyUiClaim } from '../src/ui-claims.js';
import { detectContradictions } from '../src/contradictions.js';
import { detectPageIssues } from '../src/detectors.js';

// Labeled set: expected reading of visible text, by category.
const LABELED = {
  success: [
    'Payment successful', 'Your profile was updated', 'Thank you for your order', 'Message sent',
    'Changes saved successfully', 'Payment successful. No errors found.', 'Not only saved but shared'
  ],
  negatedSuccess: [
    'Payment unsuccessful', 'Not saved. Please retry.', 'Upload was not completed', 'Changes could not be saved',
    "Your file wasn't sent", 'No changes were saved', 'Profile was never updated', 'Registration incomplete'
  ],
  error: ['Payment failed', 'Something went wrong', 'Page not found', 'Invalid card number', 'Unable to process your request', '1 error'],
  negatedError: ['No errors found', '0 errors', 'Error-free checkout'],
  mixed: ['Saved, but the upload failed', 'Payment successful. Card declined: invalid CVC'],
  neutral: ['Invalidate cache', 'Your consent is required', 'Cart abandoned', 'Ready', 'Presentation mode']
};
const EXPECTED_KIND = { success: 'success', negatedSuccess: 'error', error: 'error', negatedError: 'neutral', mixed: 'mixed', neutral: 'neutral' };

test('ui claim classifier reads the labeled set with negation and whole-word cues', () => {
  for (const [category, texts] of Object.entries(LABELED)) {
    for (const text of texts) assert.equal(classifyUiClaim(text).kind, EXPECTED_KIND[category], `${category}: "${text}"`);
  }
});

test('ui claim classifier explains each decision', () => {
  const out = classifyUiClaim('Upload was not completed');
  assert.deepEqual(out.cues, [{ cue: 'completed', kind: 'success', negated: true, negatedBy: 'not', clause: 'upload was not completed' }]);
  assert.equal(classifyUiClaim('Payment unsuccessful').cues[0].negatedBy, 'unsuccessful');
  // A negation does not reach across a terminator or a clause boundary.
  assert.equal(classifyUiClaim('Payment failed, but the order was saved').kind, 'mixed');
  assert.equal(classifyUiClaim('No. It was saved').kind, 'success');
  assert.deepEqual(classifyUiClaim('').cues, []);
});

const FAILED = [{ method: 'POST', url: 'https://example.test/api/pay', status: 500 }];
const transition = (text, network = FAILED) => detectContradictions({
  before: { url: 'https://example.test/checkout', text: 'Ready', textHash: '1' },
  after: { url: 'https://example.test/checkout', text, textHash: '2' },
  network
});
const codes = (findings) => findings.map(f => f.code);

test('CONTRADICTION-001 is not confirmed for negated or mixed success wording', () => {
  for (const text of [...LABELED.negatedSuccess, ...LABELED.mixed, ...LABELED.neutral]) {
    assert.equal(codes(transition(text)).includes('CONTRADICTION-001'), false, `"${text}"`);
  }
});

test('CONTRADICTION-001 still confirms a plain success claim after a failed request', () => {
  for (const text of LABELED.success) {
    const finding = transition(text).find(f => f.code === 'CONTRADICTION-001');
    assert.ok(finding, `"${text}"`);
    assert.equal(finding.confidence, 'confirmed');
    assert.equal(finding.evidence.uiClaim.kind, 'success');
  }
  // The previous substring check missed this one: "errors" inside "No errors found" blocked the finding.
  assert.ok(codes(transition('Payment successful. No errors found.')).includes('CONTRADICTION-001'));
  // No failed request, no contradiction.
  assert.deepEqual(transition('Payment successful', [{ method: 'POST', url: 'https://example.test/api/pay', status: 200 }]), []);
});

test('CONTRADICTION-002 is not confirmed when the page shows a clear error', () => {
  for (const text of [...LABELED.error, ...LABELED.negatedSuccess, ...LABELED.mixed]) {
    assert.equal(codes(transition(text)).includes('CONTRADICTION-002'), false, `"${text}"`);
  }
});

test('CONTRADICTION-002 reports a neutral change for review, never as confirmed', () => {
  for (const text of ['Ready for checkout', 'Order summary', 'No errors found']) {
    const finding = transition(text).find(f => f.code === 'CONTRADICTION-002');
    assert.ok(finding, `"${text}"`);
    // A neutral change does not prove the failure was hidden from the user.
    assert.equal(finding.confidence, 'observed');
  }
  // A success claim is CONTRADICTION-001; the same occurrence is not reported again as CONTRADICTION-002.
  assert.deepEqual(codes(transition('Payment successful')), ['CONTRADICTION-001']);
  // Unchanged text or no failed request: nothing to report.
  assert.deepEqual(detectContradictions({ before: { url: 'u', textHash: '1' }, after: { url: 'u', text: 'Ready', textHash: '1' }, network: FAILED }), []);
  assert.deepEqual(transition('Ready for checkout', []), []);
});

const truth003 = (state, text, failedRequests = []) =>
  detectPageIssues({ url: 'https://example.test/checkout', state, text, failedRequests }).filter(f => f.code === 'TRUTH-003');

test('TRUTH-003 re-reads the keyword page label before reporting an unexplained error', () => {
  // The page label calls these "error" by keyword; the text shows no error.
  for (const text of ['No errors found', 'Saved with no errors', 'Invalidate cache', '0 errors']) assert.deepEqual(truth003('error', text), [], `"${text}"`);
  // Genuine visible errors without a failed request are still reported.
  for (const text of ['Payment failed', 'Something went wrong', 'Saved, but the upload failed']) {
    const [finding] = truth003('error', text);
    assert.ok(finding, `"${text}"`);
    assert.equal(finding.confidence, 'observed');
    assert.ok(finding.evidence.uiClaim);
  }
  // The label calls these "success"; the text is a negated success, so an error is visible.
  for (const text of ['Payment unsuccessful', 'Upload was not completed']) assert.equal(truth003('success', text).length, 1, `"${text}"`);
  assert.deepEqual(truth003('success', 'Payment successful'), []);
  // An observed failed request explains the error, and other labels are untouched.
  assert.deepEqual(truth003('error', 'Payment failed', [{ url: '/api/pay', status: 500 }]), []);
  assert.deepEqual(truth003('not-found', 'Page not found'), []);
  assert.deepEqual(truth003('neutral', 'Unable to process'), []);
});
