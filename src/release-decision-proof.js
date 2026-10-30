import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const RELEASE_DECISION_SCHEMA = 'witness-release-decision.v1';
export const RELEASE_DECISION_SIGNATURE_SCHEMA = 'witness-release-decision-signature.v1';
export const RELEASE_DECISION_SIGNATURE_ALGORITHM = 'Ed25519';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function canonicalize(value) {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return '[' + value.map(item => item === undefined ? 'null' : canonicalize(item)).join(',') + ']';
  }
  const keys = Object.keys(value)
    .filter(key => value[key] !== undefined)
    .sort();
  return '{' + keys.map(key => JSON.stringify(key) + ':' + canonicalize(value[key])).join(',') + '}';
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function assertKid(value) {
  const kid = String(value || '').trim();
  if (!kid || kid.length > 128) throw new Error('Release decision signer key id must be a non-empty string of at most 128 characters.');
  return kid;
}

function resolvePrivateKey(privateKey) {
  try {
    const key = privateKey instanceof crypto.KeyObject ? privateKey : crypto.createPrivateKey(privateKey);
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('not ed25519');
    return key;
  } catch (error) {
    throw new Error('Release decision signing key must be an Ed25519 private key: ' + String(error?.message || error).slice(0, 300));
  }
}

function resolvePublicKey(publicKey) {
  try {
    const key = publicKey instanceof crypto.KeyObject ? publicKey : crypto.createPublicKey(publicKey);
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('not ed25519');
    return key;
  } catch (error) {
    throw new Error('Release decision public key must be an Ed25519 public key: ' + String(error?.message || error).slice(0, 300));
  }
}

export function createReleaseDecisionSigningBytes(proof) {
  if (!isPlainObject(proof)) throw new Error('Release decision proof must be an object.');
  const { publisherSignature, ...unsigned } = proof;
  return Buffer.from(canonicalize(unsigned), 'utf8');
}

function normalizeArray(value) {
  return Array.isArray(value) ? value : [];
}

function isSha256Hex(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function normalizeSource(result, evidence = null) {
  const runId = String(result?.runId || result?.repository?.runId || '').trim();
  const repositoryHead = String(result?.repository?.git?.head || result?.repositoryHead || '').trim();
  if (!runId) throw new Error('Release decision source runId is required.');
  if (!repositoryHead) throw new Error('Release decision source repositoryHead is required.');
  if (evidence === null || evidence === undefined) return {runId, repositoryHead};
  // The evidence bundle the decision was made over, named by the digests of its evidence chain and of its result.json.
  if (!isSha256Hex(evidence.evidenceSha256) || !isSha256Hex(evidence.resultSha256)) {
    throw new Error('Release decision evidence must name the bundle\'s evidenceSha256 and resultSha256 as SHA-256 hex digests.');
  }
  return {runId, repositoryHead, evidenceSha256: evidence.evidenceSha256, resultSha256: evidence.resultSha256};
}

export function buildReleaseDecisionProof({
  result,
  gate,
  enforcement = {},
  license = null,
  strict = Boolean(enforcement?.mode === 'strict'),
  evidence = null,
  generatedAt = new Date().toISOString()
} = {}) {
  if (!isPlainObject(result)) throw new Error('Release decision proof requires the scan result.');
  if (!isPlainObject(gate)) throw new Error('Release decision proof requires the evaluated release gate.');

  const source = normalizeSource(result, evidence);
  const regressions = {
    authorization: normalizeArray(result.regressionMemory?.authorizationRegressions),
    criticalWorkflow: normalizeArray(result.regressionMemory?.criticalWorkflowRegressions),
    behaviorDrift: normalizeArray(result.regressionMemory?.behaviorDrifts)
  };

  const decision = gate.status === 'PASS' ? 'PASS' : 'BLOCK';
  const policy = {
    strict: Boolean(strict),
    gate: {...(gate.policy || {})},
    policySha256: sha256(canonicalize({
      strict: Boolean(strict),
      gate: gate.policy || {}
    }))
  };

  return {
    schema: RELEASE_DECISION_SCHEMA,
    generatedAt,
    source,
    policy,
    license: license ? {
      plan: license.plan || null,
      licenseId: license.licenseId || null,
      kid: license.kid || null,
      repositoryUrl: license.repoUrl || license.repositoryUrl || null
    } : null,
    gate: {
      status: String(gate.status),
      mode: String(gate.mode || enforcement?.mode || 'standard'),
      reasons: [...normalizeArray(gate.reasons)],
      metrics: {...(gate.metrics || {})}
    },
    regressions: {
      authorization: [...regressions.authorization],
      criticalWorkflow: [...regressions.criticalWorkflow],
      behaviorDrift: [...regressions.behaviorDrift]
    },
    decision
  };
}

export async function signReleaseDecisionProof(proof, { privateKey = null, signer = null, kid = null } = {}) {
  const keyId = assertKid(kid || signer?.kid);
  let signature = signer?.sign
    ? await signer.sign(createReleaseDecisionSigningBytes(proof))
    : crypto.sign(null, createReleaseDecisionSigningBytes(proof), resolvePrivateKey(privateKey));

  if (signature instanceof Uint8Array || Buffer.isBuffer(signature)) {
    signature = Buffer.from(signature).toString('base64url');
  }

  const encoded = String(signature || '');
  if (!/^[A-Za-z0-9_-]{86}$/.test(encoded)) {
    throw new Error('Release decision signer must return a base64url Ed25519 signature.');
  }

  return {
    ...proof,
    publisherSignature: {
      schema: RELEASE_DECISION_SIGNATURE_SCHEMA,
      algorithm: RELEASE_DECISION_SIGNATURE_ALGORITHM,
      kid: keyId,
      signature: encoded
    }
  };
}

export function validateReleaseDecisionProof(proof) {
  if (!isPlainObject(proof)) return {valid:false, reason:'schema-invalid'};
  if (proof.schema !== RELEASE_DECISION_SCHEMA) return {valid:false, reason:'schema-invalid'};
  if (typeof proof.generatedAt !== 'string' || !Number.isFinite(Date.parse(proof.generatedAt))) {
    return {valid:false, reason:'schema-invalid'};
  }
  if (!isPlainObject(proof.source) ||
      typeof proof.source.runId !== 'string' || !proof.source.runId.trim() ||
      typeof proof.source.repositoryHead !== 'string' || !proof.source.repositoryHead.trim()) {
    return {valid:false, reason:'schema-invalid'};
  }
  // Decisions written before the bundle digests were recorded name neither; one that names either must name both.
  if ((proof.source.evidenceSha256 !== undefined || proof.source.resultSha256 !== undefined) &&
      !(isSha256Hex(proof.source.evidenceSha256) && isSha256Hex(proof.source.resultSha256))) {
    return {valid:false, reason:'schema-invalid'};
  }
  if (!isPlainObject(proof.policy) ||
      typeof proof.policy.strict !== 'boolean' ||
      !isPlainObject(proof.policy.gate) ||
      !/^[a-f0-9]{64}$/.test(String(proof.policy.policySha256 || ''))) {
    return {valid:false, reason:'schema-invalid'};
  }
  if (!isPlainObject(proof.gate) ||
      !['PASS','REVIEW','FAIL','BLOCKED'].includes(proof.gate.status) ||
      !Array.isArray(proof.gate.reasons) ||
      !isPlainObject(proof.gate.metrics)) {
    return {valid:false, reason:'schema-invalid'};
  }
  if (!isPlainObject(proof.regressions) ||
      !Array.isArray(proof.regressions.authorization) ||
      !Array.isArray(proof.regressions.criticalWorkflow) ||
      !Array.isArray(proof.regressions.behaviorDrift)) {
    return {valid:false, reason:'schema-invalid'};
  }
  if (!['PASS','BLOCK'].includes(proof.decision)) return {valid:false, reason:'schema-invalid'};

  const expectedPolicyHash = sha256(canonicalize({
    strict: proof.policy.strict,
    gate: proof.policy.gate
  }));
  if (proof.policy.policySha256 !== expectedPolicyHash) {
    return {valid:false, reason:'policy-digest-mismatch'};
  }

  return {valid:true, reason:null};
}

export function verifyReleaseDecisionProof(proof, { publicKeys = null } = {}) {
  const schemaCheck = validateReleaseDecisionProof(proof);
  if (!schemaCheck.valid) {
    return {
      valid:false,
      authenticated:false,
      kid:proof?.publisherSignature?.kid || null,
      reason:schemaCheck.reason
    };
  }
  const signature = proof?.publisherSignature;
  if (!signature) return {valid:false,authenticated:false,kid:null,reason:'publisher-signature-missing'};
  if (signature.schema !== RELEASE_DECISION_SIGNATURE_SCHEMA || signature.algorithm !== RELEASE_DECISION_SIGNATURE_ALGORITHM) {
    return {valid:false,authenticated:false,kid:signature.kid || null,reason:'publisher-signature-contract-invalid'};
  }

  const kid = String(signature.kid || '');
  const raw = Buffer.from(String(signature.signature || ''), 'base64url');
  if (raw.length !== 64) return {valid:false,authenticated:false,kid:kid || null,reason:'publisher-signature-length-invalid'};

  const candidate = typeof publicKeys === 'string'
    ? publicKeys
    : (publicKeys && typeof publicKeys === 'object' ? publicKeys[kid] : null);
  if (!candidate) return {valid:false,authenticated:false,kid:kid || null,reason:'publisher-public-key-unavailable'};

  try {
    const valid = crypto.verify(null, createReleaseDecisionSigningBytes(proof), resolvePublicKey(candidate), raw);
    return {valid,authenticated:valid,kid:kid || null,reason:valid ? null : 'publisher-signature-invalid'};
  } catch (error) {
    return {
      valid:false,
      authenticated:false,
      kid:kid || null,
      reason:'publisher-signature-verification-error',
      error:String(error?.message || error).slice(0,300)
    };
  }
}

export async function loadReleaseDecisionSigner({filePath = null, kid = null, env = process.env} = {}) {
  const resolvedPath = filePath || env?.WITNESS_RELEASE_DECISION_SIGNING_KEY_FILE;
  const keyId = kid || env?.WITNESS_RELEASE_DECISION_SIGNING_KEY_ID;
  if (!resolvedPath && !keyId) return null;
  if (!resolvedPath || !keyId) {
    throw new Error('Release decision signing requires both a signing key file and signing key id.');
  }

  let raw;
  try {
    raw = await fs.readFile(path.resolve(resolvedPath), 'utf8');
  } catch (error) {
    throw new Error(
      'Could not read release decision signing key file "' +
      path.resolve(resolvedPath) + '": ' +
      String(error?.message || error).slice(0, 300)
    );
  }

  const key = resolvePrivateKey(raw.trim());
  return Object.freeze({
    kid: assertKid(keyId),
    sign: (bytes) => crypto.sign(null, bytes, key).toString('base64url')
  });
}

export async function writeReleaseDecisionProof(filePath, proof) {
  const resolved = path.resolve(filePath);
  await fs.mkdir(path.dirname(resolved), {recursive:true});
  await fs.writeFile(resolved, JSON.stringify(proof, null, 2) + '\n');
  return resolved;
}

export async function readReleaseDecisionProof(filePath) {
  return JSON.parse(await fs.readFile(path.resolve(filePath), 'utf8'));
}

export async function verifyStoredReleaseDecisionProof(filePath, {publicKeys = null} = {}) {
  const proof = await readReleaseDecisionProof(filePath);
  return {proof, verification:verifyReleaseDecisionProof(proof, {publicKeys})};
}
