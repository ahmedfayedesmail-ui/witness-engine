// Preloaded by `npm test`: gives the run its own WITNESS_HOME so per-install grant keys
// are created in a temporary directory, never in the developer's ~/.witness.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if (!process.env.WITNESS_HOME) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'witness-test-home-'));
  process.env.WITNESS_HOME = dir;
  process.on('exit', () => {
    try { fs.rmSync(dir, {recursive: true, force: true}); } catch {}
  });
}
