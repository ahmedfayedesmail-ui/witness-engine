import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

import { verifyEvidenceBundle } from './evidence.js';
import {
  loadEvidencePublisherPublicKeys,
  loadEvidencePublisherSigner
} from './evidence-signing.js';

export const PUBLIC_PROOF_SCHEMA = 'witness-public-proof.v1';
export const PUBLIC_PROOF_SIGNATURE_SCHEMA = 'witness-public-proof-signature.v1';
export const PUBLIC_PROOF_SIGNATURE_ALGORITHM = 'Ed25519';

const METRIC_KEYS = Object.freeze([
  'pagesVisited',
  'statesObserved',
  'actionsInventoried',
  'safeActionsExecuted',
  'confirmedFindings',
  'businessTruthChecks',
  'businessTruthContradictions',
  'high',
  'medium',
  'low'
]);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function canonicalize(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalize(value[key])).join(',') + '}';
}

function assertKeyId(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 128) {
    throw new Error('Public proof publisher key id must be a non-empty string of at most 128 characters.');
  }
  return value;
}

function resolvePrivateKey(privateKey) {
  try {
    const key = privateKey instanceof crypto.KeyObject ? privateKey : crypto.createPrivateKey(privateKey);
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('not ed25519');
    return key;
  } catch (error) {
    throw new Error('Public proof signing key is not a valid Ed25519 private key: ' + String(error?.message || error).slice(0, 300));
  }
}

function resolvePublicKey(publicKey) {
  try {
    const key = publicKey instanceof crypto.KeyObject ? publicKey : crypto.createPublicKey(publicKey);
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('not ed25519');
    return key;
  } catch (error) {
    throw new Error('Public proof public key is not a valid Ed25519 public key: ' + String(error?.message || error).slice(0, 300));
  }
}

function normalizeMetric(value) {
  const number = Number(value || 0);
  if (!Number.isSafeInteger(number) || number < 0) {
    throw new Error('Public proof metrics must be non-negative safe integers.');
  }
  return number;
}

function readMetrics(result) {
  const summary = result?.summary;
  if (!isPlainObject(summary)) throw new Error('Run result is missing a summary object.');
  return Object.fromEntries(METRIC_KEYS.map(key => [key, normalizeMetric(summary[key])]));
}

export function createPublicProofSigningBytes(proof) {
  if (!isPlainObject(proof)) throw new Error('Public proof must be an object.');
  const { publisherSignature, ...unsignedProof } = proof;
  return Buffer.from(canonicalize(unsignedProof), 'utf8');
}

export function buildPublicProof({ result, manifest, generatedAt = new Date().toISOString() } = {}) {
  if (!isPlainObject(result)) throw new Error('Run result is required.');
  if (!isPlainObject(manifest)) throw new Error('Evidence manifest is required.');
  if (!manifest.evidenceSha256 || !manifest.publisherSignature) {
    throw new Error('Public proof requires a finalized, publisher-authenticated evidence manifest.');
  }

  const runId = String(result.runId || manifest.meta?.runId || '').trim();
  if (!runId) throw new Error('Public proof source runId is required.');
  const repositoryHead = String(result.repository?.git?.headFull || '').trim();
  if (!/^[0-9a-f]{40}$/i.test(repositoryHead)) throw new Error('Public proof source repository head is required.');

  return {
    schema: PUBLIC_PROOF_SCHEMA,
    generatedAt,
    source: {
      runId,
      repositoryHead,
      evidenceSha256: String(manifest.evidenceSha256),
      evidencePublisherSignature: manifest.publisherSignature
    },
    metrics: readMetrics(result)
  };
}

export function signPublicProof(proof, { privateKey = null, signer = null, kid = null } = {}) {
  const keyId = assertKeyId(kid || signer?.kid);
  let signature;
  if (signer?.sign) {
    signature = signer.sign(createPublicProofSigningBytes(proof));
  } else {
    const key = resolvePrivateKey(privateKey);
    signature = crypto.sign(null, createPublicProofSigningBytes(proof), key).toString('base64url');
  }

  if (signature instanceof Uint8Array || Buffer.isBuffer(signature)) {
    signature = Buffer.from(signature).toString('base64url');
  }
  if (typeof signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(signature)) {
    throw new Error('Public proof signer must return a base64url Ed25519 signature.');
  }

  return {
    ...proof,
    publisherSignature: {
      schema: PUBLIC_PROOF_SIGNATURE_SCHEMA,
      algorithm: PUBLIC_PROOF_SIGNATURE_ALGORITHM,
      kid: keyId,
      signature
    }
  };
}

export function verifyPublicProof(proof, { publicKeys } = {}) {
  if (!isPlainObject(proof?.publisherSignature)) {
    return { valid: false, authenticated: false, kid: null, reason: 'publisher-signature-missing' };
  }
  const signature = proof.publisherSignature;
  if (signature.schema !== PUBLIC_PROOF_SIGNATURE_SCHEMA || signature.algorithm !== PUBLIC_PROOF_SIGNATURE_ALGORITHM) {
    return { valid: false, authenticated: false, kid: signature.kid || null, reason: 'publisher-signature-contract-invalid' };
  }

  const rawSignature = Buffer.from(String(signature.signature || ''), 'base64url');
  if (rawSignature.length !== 64) {
    return { valid: false, authenticated: false, kid: signature.kid || null, reason: 'publisher-signature-length-invalid' };
  }

  const keyId = String(signature.kid || '');
  const candidate = typeof publicKeys === 'string'
    ? publicKeys
    : (publicKeys && typeof publicKeys === 'object' ? publicKeys[keyId] : null);

  if (!candidate) {
    return { valid: false, authenticated: false, kid: keyId || null, reason: 'publisher-public-key-unavailable' };
  }

  try {
    const valid = crypto.verify(
      null,
      createPublicProofSigningBytes(proof),
      resolvePublicKey(candidate),
      rawSignature
    );
    return {
      valid,
      authenticated: valid,
      kid: keyId || null,
      reason: valid ? null : 'publisher-signature-invalid'
    };
  } catch (error) {
    return {
      valid: false,
      authenticated: false,
      kid: keyId || null,
      reason: 'publisher-signature-verification-error',
      error: String(error?.message || error).slice(0, 300)
    };
  }
}

export async function readPublicProof(filePath) {
  const resolved = path.resolve(filePath);
  return JSON.parse(await fs.readFile(resolved, 'utf8'));
}

export async function writePublicProof(filePath, proof) {
  const resolved = path.resolve(filePath);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.writeFile(resolved, JSON.stringify(proof, null, 2) + '\n');
  return resolved;
}

export async function publishPublicProofFromBundle(bundleDir, {
  publicKeys = null,
  signer = null,
  generatedAt = new Date().toISOString()
} = {}) {
  const resolvedBundle = path.resolve(bundleDir);
  const manifest = JSON.parse(await fs.readFile(path.join(resolvedBundle, 'manifest.json'), 'utf8'));
  const result = JSON.parse(await fs.readFile(path.join(resolvedBundle, 'result.json'), 'utf8'));

  const evidenceVerification = await verifyEvidenceBundle(resolvedBundle, {
    publicKeys: publicKeys || await loadEvidencePublisherPublicKeys({ kid: manifest.publisherSignature?.kid }),
    requireSignature: true
  });
  if (!evidenceVerification.authenticated) {
    throw new Error(
      'Source evidence bundle is not publisher-authenticated: ' +
      (evidenceVerification.failures || []).join('; ')
    );
  }

  const unsignedProof = buildPublicProof({ result, manifest, generatedAt });
  const proofSigner = signer || await loadEvidencePublisherSigner();
  if (!proofSigner) {
    throw new Error('Public proof publishing requires an evidence publisher signing key at runtime.');
  }

  return signPublicProof(unsignedProof, { signer: proofSigner });
}
