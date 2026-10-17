import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

test('site/index.html displays Protection Engine add-on note', async () => {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const sitePath = path.join(__dirname, '..', 'site', 'index.html');
  const html = await fs.readFile(sitePath, 'utf8');
  assert.ok(html.includes('+ $999 one-time add-on available'));
});