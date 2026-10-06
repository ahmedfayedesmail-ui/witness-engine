import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const currentDocs = [
  'docs/live-billing-activation.md',
  'docs/billing-contract.md',
  'docs/commercial-owner-control.md',
  'docs/operational-launch-gates.md',
  'docs/billing-provider-readiness-matrix.v1.md'
];

test('current billing docs stay provider-neutral until readiness is proven', () => {
  for (const relative of currentDocs) {
    const content = fs.readFileSync(path.join(ROOT, relative), 'utf8');
    assert.doesNotMatch(content, /sole live billing provider/i, relative);
    assert.doesNotMatch(content, /primary live billing provider/i, relative);
  }
});
