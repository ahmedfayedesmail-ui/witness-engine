import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  loadEvidencePublisherPublicKeys,
  loadEvidencePublisherSigner,
  signEvidenceManifest,
  verifyEvidenceManifestSignature
} from './evidence-signing.js';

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
    meta,
    entries: 0,
    headHash: state.previousHash
  };
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));

  return {
    async append(type, payload, relationships = []) {
      const entry = {
        seq: state.count + 1,
        type,
        at: new Date().toISOString(),
        previousHash: state.previousHash,
        payload,
        ...(relationships.length > 0 ? { relationships } : {})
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
      Object.assign(manifest, extra);
      delete manifest.publisherSignature;

      // Add behavioral impact map hash to manifest for integrity protection
      try {
        const behavioralImpactMapPath = path.join(dir, 'behavioral-impact-map.json');
        const behavioralImpactMapRaw = await fs.readFile(behavioralImpactMapPath, 'utf8');
        manifest.behavioralImpactMapSha256 = sha256(behavioralImpactMapRaw);
      } catch (err) {
        // Behavioral impact map is optional - don't fail finalization if it doesn't exist
      }

      if (signer) {
        manifest.publisherSignature = signEvidenceManifest(manifest, { signer });
      }

      await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
      return manifest;
    }
  };
}

export async function verifyEvidenceBundle(dir, { publicKeys = null, requireSignature = false, requireResultDigest = false } = {}) {
  const manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
  const raw = await fs.readFile(path.join(dir, 'evidence.jsonl'), 'utf8').catch(() => '');
  const lines = raw.split('\n').filter(Boolean);
  let previous = '0'.repeat(64);
  const failures = [];
  const entries = [];

  for (const line of lines) {
    const entry = JSON.parse(line);
    entries.push(entry);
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

  // Collect unique evidence types from entries
  const evidenceTypes = [...new Set(entries.map(entry => entry.type))];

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
  const resultPath = path.join(dir, 'result.json');
  const resultRaw = await fs.readFile(resultPath).catch(() => null);
  const resultDigestPresent = typeof manifest.resultSha256 === 'string' && /^[a-f0-9]{64}$/.test(manifest.resultSha256);
  const resultDigestValid = resultDigestPresent && resultRaw !== null && manifest.resultSha256 === sha256(resultRaw);
  if (manifest.resultSha256 !== undefined && !resultDigestValid) {
    failures.push('manifest resultSha256 mismatch');
  } else if (requireResultDigest && !resultDigestPresent) {
    failures.push('manifest resultSha256 required');
  }

  const resultAuthenticationValid = manifest.resultSha256 === undefined
    ? !requireResultDigest
    : resultDigestValid;

  // Verify behavioral impact map hash if present in manifest
  const behavioralImpactMapPath = path.join(dir, 'behavioral-impact-map.json');
  const behavioralImpactMapDigestPresent = typeof manifest.behavioralImpactMapSha256 === 'string' && /^[a-f0-9]{64}$/.test(manifest.behavioralImpactMapSha256);
  let behavioralImpactMapDigestValid = false;
  let behavioralImpactMapRaw = null;
  if (behavioralImpactMapDigestPresent) {
    try {
      behavioralImpactMapRaw = await fs.readFile(behavioralImpactMapPath, 'utf8');
      behavioralImpactMapDigestValid = manifest.behavioralImpactMapSha256 === sha256(behavioralImpactMapRaw);
    } catch (err) {
      // File doesn't exist or can't be read - treat as invalid if hash was expected
      behavioralImpactMapDigestValid = false;
    }
  }
  if (manifest.behavioralImpactMapSha256 !== undefined && !behavioralImpactMapDigestValid) {
    failures.push('manifest behavioralImpactMapSha256 mismatch');
  } else if (false && behavioralImpactMapDigestPresent) {
    // Only require if we decide to make it mandatory in the future
    // failures.push('manifest behavioralImpactMapSha256 required');
  }

  return {
    valid: failures.length === 0,
    authenticated: publisherSignature.present && publisherSignature.valid && evidenceDigestValid && resultAuthenticationValid,
    chainValid: !failures.some((failure) => /^(sequence |manifest entry count|manifest head hash)/.test(failure)),
    evidenceDigestValid,
    resultDigestPresent,
    resultDigestValid,
    resultSha256: resultDigestPresent ? manifest.resultSha256 : null,
    behavioralImpactMapSha256: behavioralImpactMapDigestPresent ? manifest.behavioralImpactMapSha256 : null,
    publisherSignature,
    evidenceTypes,
    entries,
    failures
  };
}
