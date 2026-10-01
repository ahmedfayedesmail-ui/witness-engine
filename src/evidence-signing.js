import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const EVIDENCE_PUBLISHER_SIGNATURE_SCHEMA = 'witness-evidence-publisher-signature.v1';
export const EVIDENCE_SIGNATURE_ALGORITHM = 'Ed25519';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function canonicalize(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
  return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonicalize(value[key])).join(',') + '}';
}

function assertKeyId(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 128) {
    throw new Error('Evidence publisher key id must be a non-empty string of at most 128 characters.');
  }
  return value;
}

function resolvePrivateKey(privateKey) {
  try {
    const key = privateKey instanceof crypto.KeyObject ? privateKey : crypto.createPrivateKey(privateKey);
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('not ed25519');
    return key;
  } catch (error) {
    throw new Error('Evidence publisher signing key is not a valid Ed25519 private key: ' + String(error?.message || error).slice(0, 300));
  }
}

function resolvePublicKey(publicKey) {
  try {
    const key = publicKey instanceof crypto.KeyObject ? publicKey : crypto.createPublicKey(publicKey);
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('not ed25519');
    return key;
  } catch (error) {
    throw new Error('Evidence publisher public key is not a valid Ed25519 public key: ' + String(error?.message || error).slice(0, 300));
  }
}

export function createEvidenceSigningBytes(manifest) {
  if (!isPlainObject(manifest)) throw new Error('Evidence manifest must be an object.');
  const { publisherSignature, ...unsignedManifest } = manifest;
  return Buffer.from(canonicalize(unsignedManifest), 'utf8');
}

export function signEvidenceManifest(manifest, { privateKey = null, signer = null, kid = null } = {}) {
  const keyId = assertKeyId(kid || signer?.kid);
  let signature;

  if (signer?.sign) {
    signature = signer.sign(createEvidenceSigningBytes(manifest));
  } else {
    const key = resolvePrivateKey(privateKey);
    signature = crypto.sign(null, createEvidenceSigningBytes(manifest), key).toString('base64url');
  }

  if (signature instanceof Uint8Array || Buffer.isBuffer(signature)) {
    signature = Buffer.from(signature).toString('base64url');
  }
  if (typeof signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(signature)) {
    throw new Error('Evidence publisher signer must return a base64url Ed25519 signature.');
  }

  return Object.freeze({
    schema: EVIDENCE_PUBLISHER_SIGNATURE_SCHEMA,
    algorithm: EVIDENCE_SIGNATURE_ALGORITHM,
    kid: keyId,
    signature
  });
}

export function verifyEvidenceManifestSignature(manifest, { publicKeys } = {}) {
  if (!isPlainObject(manifest?.publisherSignature)) {
    return Object.freeze({ present: false, valid: false, kid: null, reason: 'publisher-signature-missing' });
  }

  const signature = manifest.publisherSignature;
  if (signature.schema !== EVIDENCE_PUBLISHER_SIGNATURE_SCHEMA || signature.algorithm !== EVIDENCE_SIGNATURE_ALGORITHM) {
    return Object.freeze({ present: true, valid: false, kid: signature.kid || null, reason: 'publisher-signature-contract-invalid' });
  }

  const rawSignature = Buffer.from(String(signature.signature || ''), 'base64url');
  if (rawSignature.length !== 64) {
    return Object.freeze({ present: true, valid: false, kid: signature.kid || null, reason: 'publisher-signature-length-invalid' });
  }

  const keyId = String(signature.kid || '');
  const candidate = typeof publicKeys === 'string'
    ? publicKeys
    : (publicKeys && typeof publicKeys === 'object' ? publicKeys[keyId] : null);

  if (!candidate) {
    return Object.freeze({ present: true, valid: false, kid: keyId || null, reason: 'publisher-public-key-unavailable' });
  }

  try {
    const valid = crypto.verify(
      null,
      createEvidenceSigningBytes(manifest),
      resolvePublicKey(candidate),
      rawSignature
    );
    return Object.freeze({ present: true, valid, kid: keyId || null, reason: valid ? null : 'publisher-signature-invalid' });
  } catch (error) {
    return Object.freeze({
      present: true,
      valid: false,
      kid: keyId || null,
      reason: 'publisher-signature-verification-error',
      error: String(error?.message || error).slice(0, 300)
    });
  }
}

export async function loadEvidencePublisherSigner({ filePath = null, kid = null, env = process.env } = {}) {
  const resolvedPath = filePath || env?.WITNESS_EVIDENCE_SIGNING_KEY_FILE;
  const keyId = kid || env?.WITNESS_EVIDENCE_SIGNING_KEY_ID;
  if (!resolvedPath && !keyId) return null;
  if (!resolvedPath || !keyId) {
    throw new Error('Evidence publisher signing requires both WITNESS_EVIDENCE_SIGNING_KEY_FILE and WITNESS_EVIDENCE_SIGNING_KEY_ID.');
  }

  let raw;
  try {
    raw = await fs.readFile(path.resolve(resolvedPath), 'utf8');
  } catch (error) {
    throw new Error('Could not read evidence publisher signing key file "' + path.resolve(resolvedPath) + '": ' + String(error?.message || error).slice(0, 300));
  }

  const key = resolvePrivateKey(raw.trim());
  return Object.freeze({
    kid: assertKeyId(keyId),
    sign: (bytes) => crypto.sign(null, bytes, key).toString('base64url')
  });
}

export async function loadEvidencePublisherPublicKeys({ filePath = null, kid = null, env = process.env } = {}) {
  const resolvedPath = filePath || env?.WITNESS_EVIDENCE_PUBLIC_KEY_FILE;
  if (resolvedPath) {
    let raw;
    try {
      raw = await fs.readFile(path.resolve(resolvedPath), 'utf8');
    } catch (error) {
      throw new Error('Could not read evidence publisher public key file "' + path.resolve(resolvedPath) + '": ' + String(error?.message || error).slice(0, 300));
    }
    const trimmed = raw.trim();
    if (!trimmed) throw new Error('Evidence publisher public key file is empty.');
    if (trimmed.startsWith('{')) {
      const parsed = JSON.parse(trimmed);
      if (!isPlainObject(parsed)) throw new Error('Evidence publisher public-key JSON must be an object keyed by kid.');
      return parsed;
    }
    const keyId = kid || env?.WITNESS_EVIDENCE_PUBLIC_KEY_ID;
    if (!keyId) throw new Error('A key id is required when the evidence publisher public-key file contains a single PEM key.');
    return {[keyId]: trimmed};
  }

  const keySet = env?.WITNESS_EVIDENCE_PUBLIC_KEYS?.trim();
  if (keySet) {
    const parsed = JSON.parse(keySet);
    if (!isPlainObject(parsed)) throw new Error('WITNESS_EVIDENCE_PUBLIC_KEYS must contain a JSON object keyed by kid.');
    return parsed;
  }

  const singleKey = env?.WITNESS_EVIDENCE_PUBLIC_KEY?.trim();
  if (singleKey) {
    const keyId = kid || env?.WITNESS_EVIDENCE_PUBLIC_KEY_ID;
    if (!keyId) throw new Error('WITNESS_EVIDENCE_PUBLIC_KEY_ID is required with WITNESS_EVIDENCE_PUBLIC_KEY.');
    return {[keyId]: singleKey};
  }

  return null;
}
