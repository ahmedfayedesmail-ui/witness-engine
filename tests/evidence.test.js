import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createEvidenceStore, verifyEvidenceBundle } from '../src/evidence.js';

test('evidence chain is independently verifiable', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-'));
  const store = await createEvidenceStore(dir, { test: true });
  await store.append('alpha', { x: 1 });
  await store.append('beta', { x: 2 });
  await store.finalize();
  const result = await verifyEvidenceBundle(dir);
  assert.equal(result.valid, true);
  assert.equal(result.entries.length, 2);
});

test('tampering is detected', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-'));
  const store = await createEvidenceStore(dir, {});
  await store.append('alpha', { x: 1 });
  await store.finalize();
  const file = path.join(dir, 'evidence.jsonl');
  const raw = await fs.readFile(file, 'utf8');
  await fs.writeFile(file, raw.replace('"x":1', '"x":99'));
  const result = await verifyEvidenceBundle(dir);
  assert.equal(result.valid, false);
});
