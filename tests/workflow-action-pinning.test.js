import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Phase J dependency integrity: workflow actions are pinned to a commit, except the ones
// listed here, whose commit could not be confirmed offline. Shrink this list, never grow it.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UNPINNED_ALLOWED = new Set(['actions/setup-node@v6']);

test('workflow actions are pinned to full commit SHAs', async () => {
  const dir = path.join(ROOT, '.github', 'workflows');
  const unpinned = [];
  for (const name of await fs.readdir(dir)) {
    if (!/\.ya?ml$/.test(name)) continue;
    const text = await fs.readFile(path.join(dir, name), 'utf8');
    for (const match of text.matchAll(/uses:\s*([^\s#]+)/g)) {
      const ref = match[1];
      if (ref.startsWith('./')) continue;
      if (!/@[0-9a-f]{40}$/.test(ref) && !UNPINNED_ALLOWED.has(ref)) unpinned.push(name + ': ' + ref);
    }
  }
  assert.deepEqual(unpinned, []);
});

test('CI installs dependencies without running package scripts', async () => {
  const text = await fs.readFile(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const installs = [...text.matchAll(/run:\s*(npm (?:install|ci)[^\n]*)/g)].map((m) => m[1]);
  assert.ok(installs.length > 0);
  for (const command of installs) assert.match(command, /--ignore-scripts/, command);
});
