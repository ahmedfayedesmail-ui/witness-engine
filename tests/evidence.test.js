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
  assert.equal(result.entries, 2);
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


test('evidence store redacts sensitive URLs and error text at the final persistence boundary', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'witness-evidence-redaction-'));
  const store = await createEvidenceStore(dir,{startUrl:'https://app.example/?token=SYNTHETIC-META-TOKEN'});
  await store.append('page.scanned',{
    page:{
      url:'https://app.example/account?token=SYNTHETIC-TOKEN',
      text:'WebSocket connection to "wss://app.example/socket?secret=SYNTHETIC-SECRET" failed',
      action:{href:'https://app.example/next?email=person@example.test'}
    },
    finding:{evidence:{error:'Authorization: Bearer SYNTHETIC-BEARER'}}
  });
  await store.finalize({note:'request failed at https://app.example/?password=SYNTHETIC-PASSWORD'});

  const evidence = await fs.readFile(path.join(dir,'evidence.jsonl'),'utf8');
  const manifest = await fs.readFile(path.join(dir,'manifest.json'),'utf8');
  const serialized = evidence + manifest;
  for (const secret of ['SYNTHETIC-TOKEN','SYNTHETIC-SECRET','person@example.test','SYNTHETIC-BEARER','SYNTHETIC-PASSWORD','SYNTHETIC-META-TOKEN']) {
    assert.equal(serialized.includes(secret),false,secret);
  }
  assert.match(evidence,/token=%5BREDACTED%5D/);
  assert.match(evidence,/secret=%5BREDACTED%5D/);
  assert.match(evidence,/email=%5BREDACTED%5D/);
  assert.match(evidence,/Bearer \[REDACTED\]/i);
});
