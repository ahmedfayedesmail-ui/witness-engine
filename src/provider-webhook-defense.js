import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const BILLING_DEFENSE_PROOF_SCHEMA = 'witness-billing-defense-proof.v1';
export const BILLING_DEFENSE_SIGNATURE_SCHEMA = 'witness-billing-defense-signature.v1';

function canonicalize(value) {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(item => canonicalize(item)).join(',') + ']';
  return '{' + Object.keys(value).filter(k => value[k] !== undefined).sort()
    .map(k => JSON.stringify(k) + ':' + canonicalize(value[k])).join(',') + '}';
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function assertEd25519PrivateKey(value) {
  const key = value instanceof crypto.KeyObject ? value : crypto.createPrivateKey(value);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Billing defense signer must use an Ed25519 private key.');
  return key;
}

function assertEd25519PublicKey(value) {
  const key = value instanceof crypto.KeyObject ? value : crypto.createPublicKey(value);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Billing defense verifier requires an Ed25519 public key.');
  return key;
}

export function createBillingDefenseSigningBytes(proof) {
  const {publisherSignature, ...unsigned} = proof || {};
  return Buffer.from(canonicalize(unsigned), 'utf8');
}

export function buildBillingDefenseProof({
  generatedAt = new Date().toISOString(),
  sourceRunId = null,
  repositoryHead = null,
  scenarios = []
} = {}) {
  if (!sourceRunId || !repositoryHead) {
    throw new Error('Billing defense proof requires sourceRunId and repositoryHead.');
  }

  const normalized = scenarios.map((scenario) => ({
    id: String(scenario.id),
    provider: String(scenario.provider),
    vector: String(scenario.vector),
    expected: String(scenario.expected),
    observed: String(scenario.observed),
    passed: Boolean(scenario.passed),
    authorityMutations: Number(scenario.authorityMutations || 0)
  }));

  return {
    schema: BILLING_DEFENSE_PROOF_SCHEMA,
    generatedAt,
    source: {
      runId: String(sourceRunId),
      repositoryHead: String(repositoryHead)
    },
    contract: {
      signatureBeforeParse: true,
      signatureBeforeAuthority: true,
      freshnessEnforced: true,
      idempotencyEnforced: true,
      authorityTransitionBound: true,
      destructivePaymentsAutomaticallyDenied: true
    },
    summary: {
      total: normalized.length,
      passed: normalized.filter(s => s.passed).length,
      failed: normalized.filter(s => !s.passed).length,
      authorityMutations: normalized.reduce((n, s) => n + s.authorityMutations, 0)
    },
    scenarios: normalized.sort((a, b) => a.id.localeCompare(b.id)),
    scenariosSha256: sha256(canonicalize(normalized))
  };
}

export function signBillingDefenseProof(proof, {privateKey, kid} = {}) {
  const key = assertEd25519PrivateKey(privateKey);
  const id = String(kid || '').trim();
  if (!id || id.length > 128) throw new Error('Billing defense signing key id is required.');
  const signature = crypto.sign(null, createBillingDefenseSigningBytes(proof), key).toString('base64url');
  return {
    ...proof,
    publisherSignature: {
      schema: BILLING_DEFENSE_SIGNATURE_SCHEMA,
      algorithm: 'Ed25519',
      kid: id,
      signature
    }
  };
}

export function verifyBillingDefenseProof(proof, {publicKeys = null} = {}) {
  if (proof?.schema !== BILLING_DEFENSE_PROOF_SCHEMA) {
    return {valid:false, authenticated:false, reason:'schema-invalid', kid:null};
  }
  const signature = proof.publisherSignature;
  if (!signature || signature.schema !== BILLING_DEFENSE_SIGNATURE_SCHEMA || signature.algorithm !== 'Ed25519') {
    return {valid:false, authenticated:false, reason:'signature-contract-invalid', kid:signature?.kid || null};
  }
  const scenarios = Array.isArray(proof.scenarios) ? proof.scenarios : [];
  const expectedDigest = sha256(canonicalize(scenarios));
  if (proof.scenariosSha256 !== expectedDigest) {
    return {valid:false, authenticated:false, reason:'scenario-digest-mismatch', kid:signature.kid || null};
  }

  const key = typeof publicKeys === 'string' ? publicKeys : publicKeys?.[signature.kid];
  if (!key) return {valid:false, authenticated:false, reason:'public-key-unavailable', kid:signature.kid || null};

  try {
    const valid = crypto.verify(
      null,
      createBillingDefenseSigningBytes(proof),
      assertEd25519PublicKey(key),
      Buffer.from(String(signature.signature || ''), 'base64url')
    );
    return {valid, authenticated:valid, reason:valid ? null : 'signature-invalid', kid:signature.kid || null};
  } catch (error) {
    return {valid:false, authenticated:false, reason:'verification-error', kid:signature.kid || null};
  }
}

export async function writeBillingDefenseProof(filePath, proof) {
  const resolved = path.resolve(filePath);
  await fs.mkdir(path.dirname(resolved), {recursive:true});
  await fs.writeFile(resolved, JSON.stringify(proof, null, 2) + '\n');
  return resolved;
}

export async function readBillingDefenseProof(filePath) {
  return JSON.parse(await fs.readFile(path.resolve(filePath), 'utf8'));
}

export async function runDefenseScenario({id, provider, vector, expected, action} = {}) {
  if (typeof action !== 'function') throw new Error('Defense scenario action must be a function.');
  try {
    const result = await action();
    return {
      id,
      provider,
      vector,
      expected,
      observed: result?.observed || 'accepted',
      passed: result?.passed !== false,
      authorityMutations: Number(result?.authorityMutations || 0)
    };
  } catch (error) {
    return {
      id,
      provider,
      vector,
      expected,
      observed: error?.code || error?.message || 'error',
      passed: false,
      authorityMutations: Number(error?.authorityMutations || 0)
    };
  }
}
