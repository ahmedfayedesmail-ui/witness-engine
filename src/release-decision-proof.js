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
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalize(value[key])).join(',') + '}';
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

function normalizeSource(result) {
  const runId = String(result?.runId || result?.repository?.runId || '').trim();
  const repositoryHead = String(result?.repository?.git?.head || result?.repositoryHead || '').trim();
  if (!runId) throw new Error('Release decision source runId is required.');
  if (!repositoryHead) throw new Error('Release decision source repositoryHead is required.');
  return {runId, repositoryHead};
}

export function buildReleaseDecisionProof({
  result,
  gate,
  enforcement = {},
  license = null,
  strict = Boolean(enforcement?.mode === 'strict'),
  generatedAt = new Date().toISOString()
} = {}) {
  if (!isPlainObject(result)) throw new Error('Release decision proof requires the scan result.');
  if (!isPlainObject(gate)) throw new Error('Release decision proof requires the evaluated release gate.');

  const source = normalizeSource(result);
  const regressions = {
    authorization: normalizeArray(result.regressionMemory?.authorizationRegressions),
    criticalWorkflow: normalizeArray(result.regressionMemory?.criticalWorkflowRegressions),
    behaviorDrift: normalizeArray(result.regressionMemory?.behaviorDrifts)
  };

  const decision = gate.status === 'PASS' ? 'PASS' : 'BLOCK';
  const policy = {
    strict: Boolean(strict),
    failOnMedium: Boolean(gate.policy?.mediumFailsOnlyWhenEnabled && gate.policy?.mediumFailsOnlyWhenEnabled === true && enforcement?.failOnMedium),
    blockedAlwaysBlock: Boolean(gate.policy?.blockedAlwaysBlock),
    authorizationRegressionsAlwaysFail: Boolean(gate.policy?.authorizationRegressionsAlwaysFail),
    criticalWorkflowRegressionsAlwaysFail: Boolean(gate.policy?.criticalWorkflowRegressionsAlwaysFail),
    policySha256: sha256(canonicalize(gate.policy || {}))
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
    regressions,
    decision
  };
}

export function signReleaseDecisionProof(proof, { privateKey = null, signer = null, kid = null } = {}) {
  const keyId = assertKid(kid || signer?.kid);
  let signature = signer?.sign
    ? signer.sign(createReleaseDecisionSigningBytes(proof))
    : crypto.sign(null, createReleaseDecisionSigningBytes(proof), resolvePrivateKey(privateKey));

  if (signature && typeof signature.then === 'function') {
    return Promise.resolve(signature).then((resolved) =>
      signReleaseDecisionProof({...proof, __signatureResult: resolved}, {kid: keyId})
    );
  }

  if (signature instanceof Uint8Array || Buffer.isBuffer(signature)) {
    signature = Buffer.from(signature).toString('base64url');
  }
  const encoded = String(signature || '');
  if (!/^[A-Za-z0-9_-]{86}$/.test(encoded)) {
    throw new Error('Release decision signer must return a base64url Ed25519 signature.');
  }

  const {__signatureResult: _ignored, ...unsignedProof} = proof;
  return {
    ...unsignedProof,
    publisherSignature: {
      schema: RELEASE_DECISION_SIGNATURE_SCHEMA,
      algorithm: RELEASE_DECISION_SIGNATURE_ALGORITHM,
      kid: keyId,
      signature: encoded
    }
  };
}

export function verifyReleaseDecisionProof(proof, { publicKeys = null } = {}) {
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
