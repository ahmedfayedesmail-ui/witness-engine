import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { inspectRepository } from '../src/repository.js';
import { fileURLToPath } from 'node:url';
import { classifyAction, selectSafeActions } from '../src/exploration.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('repository inspector recognizes role and backend surfaces', async () => {
  const result = await inspectRepository(projectRoot);
  assert.equal(result.schema, 'witness-repository.v1');
  assert.ok(result.scannedFiles > 0);
  assert.ok(result.roles.includes('admin') || result.roles.includes('customer'));
  assert.ok(Array.isArray(result.states));
  assert.ok(Array.isArray(result.candidateActions));
});

test('safe action classifier blocks destructive intent', () => {
  assert.equal(classifyAction('Delete account'), 'blocked-destructive');
  assert.equal(classifyAction('Open menu'), 'safe-candidate');
  assert.equal(classifyAction('Product details', 'a'), 'link-navigation');
});

test('safe action selection is bounded', () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ index: i, tag: 'a', text: `Page ${i}`, aria: '', href: `/p${i}` }));
  assert.equal(selectSafeActions(items, 5).length, 5);
});
