// A publisher-signed evidence bundle finished the way a scan finishes one: result.json first, then a manifest that names
// its digest. Strict release-gate tests read their result from one, because `witness gate --strict` reads nothing else.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createEvidenceStore } from '../../src/evidence.js';

export async function writeSignedBundle(dir, result) {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const signer = {kid: 'evidence-test', sign: (bytes) => crypto.sign(null, bytes, privateKey).toString('base64url')};
  const store = await createEvidenceStore(dir, {runId: result.runId || 'run-signed-bundle', startUrl: 'http://127.0.0.1:4100/'}, {publisherSigner: signer});
  await store.append('run.completed', {summary: result.summary || {}});
  const raw = JSON.stringify(result, null, 2);
  await fs.writeFile(path.join(dir, 'result.json'), raw);
  await store.finalize({status: 'complete', summary: result.summary || {}, resultSha256: crypto.createHash('sha256').update(raw).digest('hex')});
  // The publisher's public key goes beside the bundle, not inside it: a bundle cannot vouch for itself.
  const publicKeyFile = dir + '.evidence-public.pem';
  await fs.writeFile(publicKeyFile, publicKey.export({type: 'spki', format: 'pem'}));
  return {bundleDir: dir, publicKeyFile};
}
