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
