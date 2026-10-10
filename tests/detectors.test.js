import test from 'node:test';
import assert from 'node:assert/strict';
import { detectPageIssues } from '../src/detectors.js';

function uxFindings(buttons) {
  return detectPageIssues({
    url: 'http://app.test/',
    buttons
  }).filter(finding => finding.code === 'UX-001');
}

test('UX-001 ignores an unnamed button that is not rendered', () => {
  assert.deepEqual(uxFindings([
    { index: 2, label: '', visible: false }
  ]), []);
});

test('UX-001 still reports a rendered unnamed button with its index', () => {
  const findings = uxFindings([
    { index: 4, label: '', visible: true }
  ]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, 'low');
  assert.deepEqual(findings[0].evidence, { buttonIndex: 4 });
});

test('UX-001 does not let a hidden unnamed button obscure a separate rendered issue', () => {
  const findings = uxFindings([
    { index: 1, label: '', visible: false },
    { index: 7, label: '', visible: true }
  ]);
  assert.equal(findings.length, 1);
  assert.deepEqual(findings[0].evidence, { buttonIndex: 7 });
});

test('UX-001 preserves conservative behavior for older button records without visibility metadata', () => {
  const findings = uxFindings([
    { index: 3, label: '' }
  ]);
  assert.equal(findings.length, 1);
  assert.deepEqual(findings[0].evidence, { buttonIndex: 3 });
});
