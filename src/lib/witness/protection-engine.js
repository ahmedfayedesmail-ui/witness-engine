import crypto from 'node:crypto';

export const PROTECTION_ENGINE_ADDON_ID = 'protection-engine';
export const PROTECTION_ENGINE_SCHEMA = 'witness-protection-engine-proof.v1';
export const PROTECTION_ENGINE_SIGNATURE_SCHEMA = 'witness-protection-engine-signature.v1';
export const PROTECTION_ENGINE_SIGNATURE_ALGORITHM = 'Ed25519';
const SHA256_HEX = /^[a-f0-9]{64}$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function canonicalize(value) {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((item) => item === undefined ? 'null' : canonicalize(item)).join(',') + ']';
  return '{' + Object.keys(value).filter((key) => value[key] !== undefined).sort()
    .map((key) => JSON.stringify(key) + ':' + canonicalize(value[key])).join(',') + '}';
}

function assertKid(value) {
  const kid = String(value || '').trim();
  if (!kid || kid.length > 128) throw new Error('Protection Engine signer key id must be a non-empty string of at most 128 characters.');
  return kid;
}

function signingBytes(proof) {
  const {publisherSignature, ...unsigned} = proof;
  return Buffer.from(canonicalize(unsigned), 'utf8');
}

export function buildProtectionEngineProof({
  result,
  evidenceVerification,
  releaseEnforcement,
  criticalWorkflowProof,
  entitlement,
  evidence = null,
  generatedAt = new Date().toISOString()
} = {}) {
  if (!isPlainObject(result)) throw new Error('Protection Engine requires a scan result.');
  if (!evidenceVerification?.authenticated) {
    throw new Error('Protection Engine requires publisher-authenticated source evidence.');
  }
  if (!isPlainObject(releaseEnforcement)) throw new Error('Protection Engine requires release enforcement evidence.');
  if (!isPlainObject(criticalWorkflowProof)) throw new Error('Protection Engine requires critical workflow proof.');
  if (!entitlement || entitlement.addOnId !== PROTECTION_ENGINE_ADDON_ID) {
    throw new Error('Protection Engine requires the Protection Engine add-on entitlement.');
  }
  // The decision names the evidence bundle it was made over, by the digests of its evidence chain and of its result.json.
  if (!SHA256_HEX.test(String(evidence?.evidenceSha256)) || !SHA256_HEX.test(String(evidence?.resultSha256))) {
    throw new Error('A Protection Engine proof must name the evidence bundle it decided on (evidenceSha256 and resultSha256).');
  }

  const runId = String(result.runId || result.repository?.runId || '').trim();
  const repositoryHead = String(result.repository?.git?.head || result.repositoryHead || '').trim();
  if (!runId || !repositoryHead) throw new Error('Protection Engine source runId and repositoryHead are required.');

  const releaseStatus = String(releaseEnforcement.status || 'UNKNOWN');
  const workflowStatus = String(criticalWorkflowProof.observation?.status || 'UNKNOWN');
  const decision = releaseStatus === 'PASS' && workflowStatus === 'PASS'
    ? 'ALLOW_RELEASE'
    : 'BLOCK_RELEASE';

  return {
    schema: PROTECTION_ENGINE_SCHEMA,
    generatedAt,
    source: {
      runId,
      repositoryHead,
      evidenceSha256: evidence.evidenceSha256,
      resultSha256: evidence.resultSha256,
      evidenceAuthenticated: true
    },
    entitlement: {
      addOnId: entitlement.addOnId,
      plan: entitlement.plan,
      licenseId: entitlement.licenseId,
      repositoryUrl: entitlement.repoUrl || null,
      features: [...(entitlement.addOn?.features || [])]
    },
    protection: {
      releaseGate: {
        status: releaseStatus,
        decision: releaseEnforcement.enforcement?.decision || null,
        blocked: Boolean(releaseEnforcement.enforcement?.blocked)
      },
      criticalWorkflow: {
        status: workflowStatus,
        workflowCount: Number(criticalWorkflowProof.policy?.workflowCount || 0),
        stepCount: Number(criticalWorkflowProof.policy?.stepCount || 0)
      },
      controls: [
        'critical-workflow-protection',
        'strict-release-gate',
        'signed-defense-proof'
      ]
    },
    decision
  };
}

export function signProtectionEngineProof(proof, {signer = null, privateKey = null, kid = null} = {}) {
  if (!isPlainObject(proof) || proof.schema !== PROTECTION_ENGINE_SCHEMA) {
    throw new Error('Protection Engine proof schema is invalid.');
  }

  const keyId = assertKid(kid || signer?.kid);
  let signature = signer?.sign
    ? signer.sign(signingBytes(proof))
    : crypto.sign(null, signingBytes(proof), privateKey);

  if (signature instanceof Uint8Array || Buffer.isBuffer(signature)) {
    signature = Buffer.from(signature).toString('base64url');
  }

  const encoded = String(signature || '');
  if (!/^[A-Za-z0-9_-]{86}$/.test(encoded)) {
    throw new Error('Protection Engine signer must return an Ed25519 base64url signature.');
  }

  return {
    ...proof,
    publisherSignature: {
      schema: PROTECTION_ENGINE_SIGNATURE_SCHEMA,
      algorithm: PROTECTION_ENGINE_SIGNATURE_ALGORITHM,
      kid: keyId,
      signature: encoded
    }
  };
}

export function verifyProtectionEngineProof(proof, {publicKeys = null} = {}) {
  if (!isPlainObject(proof) || proof.schema !== PROTECTION_ENGINE_SCHEMA) {
    return {valid:false, authenticated:false, kid:null, reason:'schema-invalid'};
  }
  // Proofs written before the bundle digests were recorded name neither; one that names either must name both.
  const source = isPlainObject(proof.source) ? proof.source : {};
  if ((source.evidenceSha256 !== undefined || source.resultSha256 !== undefined) &&
      !(SHA256_HEX.test(String(source.evidenceSha256)) && SHA256_HEX.test(String(source.resultSha256)))) {
    return {valid:false, authenticated:false, kid:proof.publisherSignature?.kid || null, reason:'schema-invalid'};
  }

  const signature = proof.publisherSignature;
  if (!isPlainObject(signature) ||
      signature.schema !== PROTECTION_ENGINE_SIGNATURE_SCHEMA ||
      signature.algorithm !== PROTECTION_ENGINE_SIGNATURE_ALGORITHM) {
    return {valid:false, authenticated:false,kid:signature?.kid || null,reason:'publisher-signature-contract-invalid'};
  }

  const kid = String(signature.kid || '');
  const raw = Buffer.from(String(signature.signature || ''), 'base64url');
  if (raw.length !== 64) return {valid:false,authenticated:false,kid:kid || null,reason:'publisher-signature-length-invalid'};

  const candidate = typeof publicKeys === 'string'
    ? publicKeys
    : (publicKeys && typeof publicKeys === 'object' ? publicKeys[kid] : null);
  if (!candidate) return {valid:false,authenticated:false,kid:kid || null,reason:'publisher-public-key-unavailable'};

  try {
    const key = candidate instanceof crypto.KeyObject ? candidate : crypto.createPublicKey(candidate);
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('not ed25519');
    const valid = crypto.verify(null, signingBytes(proof), key, raw);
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
