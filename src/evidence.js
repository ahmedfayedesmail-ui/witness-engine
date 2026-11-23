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

// Reads the bundle once and verifies it. The manifest and result.json bytes it returns are the bytes it verified.
async function inspectEvidenceBundle(dir, { publicKeys = null, requireSignature = false } = {}) {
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
  let resultRaw = null;
  if (manifest.resultSha256 !== undefined) {
    resultRaw = await fs.readFile(path.join(dir, 'result.json')).catch(() => null);
    resultDigestValid = resultRaw !== null && typeof manifest.resultSha256 === 'string' && manifest.resultSha256 === sha256(resultRaw);
    if (!resultDigestValid) failures.push(resultRaw === null ? 'result.json missing' : 'manifest resultSha256 mismatch');
  }

  const report = {
    valid: failures.length === 0,
    authenticated: publisherSignature.present && publisherSignature.valid && evidenceDigestValid && resultDigestValid !== false,
    chainValid: !failures.some((failure) => /^(sequence |manifest entry count|manifest head hash)/.test(failure)),
    evidenceDigestValid,
    resultDigestValid,
    publisherSignature,
    entries: lines.length,
    failures
  };
  return {report, manifest, resultRaw};
}

export async function verifyEvidenceBundle(dir, options = {}) {
  return (await inspectEvidenceBundle(dir, options)).report;
}

// result.json is outside the hash chain. A command that decides on it reads it only from a publisher-authenticated bundle
// whose signed manifest names its digest; bundles written before scans recorded that digest are refused. The manifest and
// result it returns are the bytes that verified, not a second read. `publicKeys`, when given, replaces loading `publicKeyFile`.
export async function readAuthenticatedResult(bundle, { publicKeyFile = null, publicKeys = null, subject = 'WITNESS' } = {}) {
  const dir = path.resolve(bundle);
  const manifestRaw = await fs.readFile(path.join(dir, 'manifest.json'), 'utf8').catch((error) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw new Error(subject + ' needs an evidence bundle: there is no manifest.json in ' + dir + '.');
    throw error;
  });
  const signature = JSON.parse(manifestRaw).publisherSignature;
  // Keys are needed only to check a signature; an unsigned bundle is refused below as not publisher-authenticated.
  const keys = signature
    ? publicKeys || await loadEvidencePublisherPublicKeys({filePath: publicKeyFile, kid: signature.kid})
    : null;
  const {report: verification, manifest, resultRaw} = await inspectEvidenceBundle(dir, {publicKeys: keys, requireSignature: true});
  if (!verification.authenticated) {
    throw new Error(subject + ' source evidence is not publisher-authenticated' + (verification.failures?.length ? ': ' + verification.failures.join('; ') : '.'));
  }
  if (typeof manifest.resultSha256 !== 'string') {
    throw new Error(subject + ' source evidence does not bind result.json (the manifest has no resultSha256); re-run the scan with this WITNESS version.');
  }
  if (resultRaw === null || sha256(resultRaw) !== manifest.resultSha256) {
    throw new Error(subject + ' source result.json does not match the digest in the signed manifest.');
  }
  return {result: JSON.parse(resultRaw.toString('utf8')), manifest, verification};
}

const SHA256_HEX = /^[a-f0-9]{64}$/;

// A signature on a release decision or proof shows who signed it, not that the bundle you hold is the one it was made over.
// The signed record names that bundle by the digests of its evidence chain and of its result.json. This compares them with
// the digests in the manifest of a bundle readAuthenticatedResult has verified, and the record's run id with the result's.
export function compareBundleBinding(source, manifest, result = null) {
  const named = {evidenceSha256: source?.evidenceSha256 ?? null, resultSha256: source?.resultSha256 ?? null};
  const bundle = {evidenceSha256: manifest?.evidenceSha256 ?? null, resultSha256: manifest?.resultSha256 ?? null};
  let reason = null;
  if (named.evidenceSha256 === null && named.resultSha256 === null) reason = 'source-names-no-bundle';
  else if (!SHA256_HEX.test(String(named.evidenceSha256)) || !SHA256_HEX.test(String(named.resultSha256))) reason = 'source-digest-invalid';
  else if (named.evidenceSha256 !== bundle.evidenceSha256 || named.resultSha256 !== bundle.resultSha256) reason = 'bundle-digest-mismatch';
  else if (result && source?.runId !== undefined && String(source.runId) !== String(result.runId ?? result.repository?.runId ?? '')) reason = 'run-id-mismatch';
  return {bound: reason === null, reason, named, bundle};
}
