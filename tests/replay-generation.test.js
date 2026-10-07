import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { writeReplayScript as writeCanonicalReplay } from '../src/reproduction.js';
import { writeReplayScript as writeCompatibilityReplay } from '../src/replay.js';

test('canonical and compatibility replay surfaces generate the same observable replay', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-replay-'));
  const finding = {
    code: 'JOURNEY-001',
    persona: 'guest',
    page: 'https://app.example.test/start',
    evidence: {
      reproduction: {
        startUrl: 'https://app.example.test/start',
        persona: 'guest',
        action: 'Open dashboard',
        selector: 'a[href="/dashboard"]'
      },
      action: {
        text: 'Open dashboard',
        selector: 'a[href="/dashboard"]'
      }
    }
  };

  try {
    const canonicalPath = await writeCanonicalReplay(path.join(root, 'canonical'), finding);
    const compatibilityPath = await writeCompatibilityReplay(path.join(root, 'compatibility'), finding);
    const canonical = await fs.readFile(path.join(root, 'canonical', canonicalPath), 'utf8');
    const compatibility = await fs.readFile(path.join(root, 'compatibility', compatibilityPath), 'utf8');

    assert.equal(canonical, compatibility);
    assert.match(canonical, /settleReplayPage/);
    assert.doesNotMatch(canonical, /waitForTimeout\(500\)/);
    assert.doesNotMatch(canonical, /waitForTimeout\(750\)/);
    assert.match(canonical, /initialSettlement/);
    assert.match(canonical, /actionSettlement/);

    await new Promise((resolve, reject) => {
      import('node:child_process').then(({execFile}) => {
        execFile(process.execPath, ['--check', path.join(root, 'canonical', canonicalPath)], error => {
          if (error) reject(error);
          else resolve();
        });
      }).catch(reject);
    });
  } finally {
    await fs.rm(root, {recursive:true,force:true});
  }
});
