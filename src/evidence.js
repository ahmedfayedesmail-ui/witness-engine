import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');

export async function createEvidenceStore(dir, meta) {
  await fs.mkdir(dir, { recursive: true });
  const state = { previousHash: '0'.repeat(64), count: 0 };
  const manifest = { schema: 'witness-evidence.v1', createdAt: new Date().toISOString(), meta, entries: 0, headHash: state.previousHash };
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return {
    async append(type, payload) {
      const entry = { seq: state.count + 1, type, at: new Date().toISOString(), previousHash: state.previousHash, payload };
      const hash = sha256(canonical(entry));
      entry.hash = hash;
      state.previousHash = hash;
      state.count += 1;
      await fs.appendFile(path.join(dir, 'evidence.jsonl'), JSON.stringify(entry) + '\n');
      manifest.entries = state.count;
      manifest.headHash = state.previousHash;
      await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
      return entry;
    },
    async finalize(extra = {}) {
      const finalManifest = { ...manifest, finalizedAt: new Date().toISOString(), ...extra };
      await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(finalManifest, null, 2));
      return finalManifest;
    }
  };
}

export async function verifyEvidenceBundle(dir) {
  const manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
  const raw = await fs.readFile(path.join(dir, 'evidence.jsonl'), 'utf8').catch(() => '');
  const lines = raw.split('\n').filter(Boolean);
  let previous = '0'.repeat(64);
  const failures = [];
  for (const line of lines) {
    const entry = JSON.parse(line);
    if (entry.previousHash !== previous) failures.push(`sequence ${entry.seq}: previous hash mismatch`);
    const supplied = entry.hash;
    const unsigned = { ...entry };
    delete unsigned.hash;
    const calculated = sha256(canonical(unsigned));
    if (calculated !== supplied) failures.push(`sequence ${entry.seq}: hash mismatch`);
    previous = supplied;
  }
  if (manifest.entries !== lines.length) failures.push('manifest entry count mismatch');
  if (manifest.headHash !== previous) failures.push('manifest head hash mismatch');
  return { valid: failures.length === 0, entries: lines.length, failures };
}
