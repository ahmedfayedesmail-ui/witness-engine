import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  loadEvidencePublisherPublicKeys,
  loadEvidencePublisherSigner,
  signEvidenceManifest,
  verifyEvidenceManifestSignature
} from './evidence-signing.js';
import { redactUrlsDeep } from './url-redaction.js';

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');

export async function createEvidenceStore(dir, meta, { publisherSigner = null, requirePublisherSignature = false } = {}) {
  await fs.mkdir(dir, { recursive: true });
  const signer = publisherSigner || await loadEvidencePublisherSigner();
  const requireSignature = requirePublisherSignature ||
    ['1', 'true', 'yes'].includes(String(process.env.WITNESS_EVIDENCE_REQUIRE_SIGNATURE || '').toLowerCase());

  if (requireSignature && !signer) {
    throw new Error('Signed evidence is required, but no evidence publisher signing key is configured.');
  }

  const state = { previousHash: '0'.repeat(64), count: 0 };
  const manifest = {
    schema: 'witness-evidence.v1',
    createdAt: new Date().toISOString(),
    meta: redactUrlsDeep(meta),
    entries: 0,
    headHash: state.previousHash
  };
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));

  return {
    async append(type, payload) {
      const entry = {
        seq: state.count + 1,
        type,
        at: new Date().toISOString(),
        previousHash: state.previousHash,
        // Secret-bearing URL parts never enter the hash chain or the file.
        payload: redactUrlsDeep(payload)
      };
      const hash = sha256(canonical(entry));
      entry.hash = hash;
      state.previousHash = hash;
      state.count += 1;
      await fs.appendFile(path.join(dir, 'evidence.jsonl'), JSON.stringify(entry) + '\n');
      manifest.entries = state.count;
      manifest.headHash = state.previousHash;
      delete manifest.publisherSignature;
      delete manifest.evidenceSha256;
      await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
      return entry;
    },

    async finalize(extra = {}) {
      const evidenceRaw = await fs.readFile(path.join(dir, 'evidence.jsonl'), 'utf8').catch(() => '');
      manifest.entries = state.count;
      manifest.headHash = state.previousHash;
      manifest.evidenceSha256 = sha256(evidenceRaw);
      Object.assign(manifest, redactUrlsDeep(extra));
      delete manifest.publisherSignature;

      if (signer) {
        manifest.publisherSignature = signEvidenceManifest(manifest, { signer });
      }

      await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
      return manifest;
    }
  };
}

export async function verifyEvidenceBundle(dir, { publicKeys = null, requireSignature = false } = {}) {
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

  const evidenceSha256 = sha256(raw);
  if (manifest.evidenceSha256 && manifest.evidenceSha256 !== evidenceSha256) {
    failures.push('manifest evidenceSha256 mismatch');
  }
  const evidenceDigestPresent = typeof manifest.evidenceSha256 === 'string' && /^[a-f0-9]{64}$/.test(manifest.evidenceSha256);

  let publisherSignature = {
    present: false,
    valid: false,
    kid: null,
    reason: 'publisher-signature-missing'
  };

  if (manifest.publisherSignature) {
    const resolvedPublicKeys = publicKeys || await loadEvidencePublisherPublicKeys({kid: manifest.publisherSignature.kid});
    publisherSignature = verifyEvidenceManifestSignature(manifest, {publicKeys: resolvedPublicKeys});
    if (!publisherSignature.valid) failures.push(publisherSignature.reason || 'publisher signature verification failed');
  } else if (requireSignature) {
    failures.push('publisher signature required');
  }

  const evidenceDigestValid = evidenceDigestPresent && manifest.evidenceSha256 === evidenceSha256;

  // result.json is outside the chain. A manifest that names its digest binds it, so an edited result.json fails
  // verification; manifests written before scans recorded the digest name none, and resultDigestValid is null.
  let resultDigestValid = null;
  if (manifest.resultSha256 !== undefined) {
    const resultRaw = await fs.readFile(path.join(dir, 'result.json')).catch(() => null);
    resultDigestValid = resultRaw !== null && typeof manifest.resultSha256 === 'string' && manifest.resultSha256 === sha256(resultRaw);
    if (!resultDigestValid) failures.push(resultRaw === null ? 'result.json missing' : 'manifest resultSha256 mismatch');
  }

  return {
    valid: failures.length === 0,
    authenticated: publisherSignature.present && publisherSignature.valid && evidenceDigestValid && resultDigestValid !== false,
    chainValid: !failures.some((failure) => /^(sequence |manifest entry count|manifest head hash)/.test(failure)),
    evidenceDigestValid,
    resultDigestValid,
    publisherSignature,
    entries: lines.length,
    failures
  };
}

// result.json is outside the hash chain. A command that decides on it reads it only from a publisher-authenticated bundle
// whose signed manifest names its digest; bundles written before scans recorded that digest are refused.
export async function readAuthenticatedResult(bundle, { publicKeyFile = null, subject = 'WITNESS' } = {}) {
  const dir = path.resolve(bundle);
  const manifestRaw = await fs.readFile(path.join(dir, 'manifest.json'), 'utf8').catch((error) => {
    if (error.code === 'ENOENT') throw new Error(subject + ' needs an evidence bundle: there is no manifest.json in ' + dir + '.');
    throw error;
  });
  const manifest = JSON.parse(manifestRaw);
  // Keys are needed only to check a signature; an unsigned bundle is refused below as not publisher-authenticated.
  const publicKeys = manifest.publisherSignature
    ? await loadEvidencePublisherPublicKeys({filePath: publicKeyFile, kid: manifest.publisherSignature.kid})
    : null;
  const verification = await verifyEvidenceBundle(dir, {publicKeys, requireSignature: true});
  if (!verification.authenticated) {
    throw new Error(subject + ' source evidence is not publisher-authenticated' + (verification.failures?.length ? ': ' + verification.failures.join('; ') : '.'));
  }
  if (typeof manifest.resultSha256 !== 'string') {
    throw new Error(subject + ' source evidence does not bind result.json (the manifest has no resultSha256); re-run the scan with this WITNESS version.');
  }
  const raw = await fs.readFile(path.join(dir, 'result.json'));
  if (sha256(raw) !== manifest.resultSha256) {
    throw new Error(subject + ' source result.json does not match the digest in the signed manifest.');
  }
  return {result: JSON.parse(raw.toString('utf8')), manifest, verification};
}
