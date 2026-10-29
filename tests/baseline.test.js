import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { compareToBaseline } from '../src/baseline.js';

test('baseline comparison detects behavior and defect changes', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-baseline-'));
  const baseline = { runId: 'old', summary: { pagesVisited: 2, actionsInventoried: 4 }, graph: { nodes: [{ id: 'route:/', kind: 'route' }] }, findings: [{ code: 'RUNTIME-001', page: '/', persona: 'guest' }] };
  const current = { runId: 'new', summary: { pagesVisited: 3, actionsInventoried: 7 }, graph: { nodes: [{ id: 'route:/', kind: 'route' }, { id: 'route:/new', kind: 'route' }] }, findings: [{ code: 'CONSOLE-001', page: '/new', persona: 'guest' }] };
  const file = path.join(dir, 'result.json');
  await fs.writeFile(file, JSON.stringify(baseline));
  const diff = await compareToBaseline(current, file);
  assert.deepEqual(diff.changes.addedRoutes, ['route:/new']);
  assert.deepEqual(diff.changes.newFindings, ['CONSOLE-001|/new|guest']);
  assert.deepEqual(diff.changes.resolvedFindings, ['RUNTIME-001|/|guest']);
  assert.equal(diff.summary.newDefects, 1);
});

test('baseline comparison keeps different checks and controls on one page apart', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-baseline-identity-'));
  const bt = (checkId, selector) => ({ code: 'BUSINESS-TRUTH-001', page: '/checkout', persona: 'guest', evidence: { checkId, action: { selector } } });
  const baseline = { runId: 'old', summary: {}, graph: { nodes: [] }, findings: [bt('order-status', '#pay')] };
  const current = { runId: 'new', summary: {}, graph: { nodes: [] }, findings: [bt('order-status', '#pay'), bt('order-payment', '#pay'), bt('order-status', '#next')] };
  const file = path.join(dir, 'result.json');
  await fs.writeFile(file, JSON.stringify(baseline));
  const diff = await compareToBaseline(current, file);
  // Previously all three collapsed to BUSINESS-TRUTH-001|/checkout|guest and nothing new was reported.
  assert.deepEqual(diff.changes.newFindings, ['BUSINESS-TRUTH-001|/checkout|guest|#next|||order-status', 'BUSINESS-TRUTH-001|/checkout|guest|#pay|||order-payment']);
  assert.deepEqual(diff.changes.resolvedFindings, []);
  assert.equal(diff.summary.newDefects, 2);
  await fs.rm(dir, { recursive: true, force: true });
});
