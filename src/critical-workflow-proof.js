import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { verifyEvidenceBundle } from './evidence.js';
import { loadEvidencePublisherSigner, loadEvidencePublisherPublicKeys } from './evidence-signing.js';
import { sanitizeEvidencePayload } from './evidence-sanitizer.js';
import {
  buildRegressionSnapshot,
  evaluateCriticalWorkflowRun,
  normalizeCriticalWorkflows
} from './regression-memory.js';

export const CRITICAL_WORKFLOW_PROOF_SCHEMA = 'witness-critical-workflow-proof.v1';
export const CRITICAL_WORKFLOW_SIGNATURE_SCHEMA = 'witness-critical-workflow-signature.v1';
export const CRITICAL_WORKFLOW_SIGNATURE_ALGORITHM = 'Ed25519';

function canonicalize(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalize(value[key])).join(',') + '}';
}

function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }

function signingBytes(proof) {
  const { publisherSignature, ...unsigned } = proof;
  return Buffer.from(canonicalize(unsigned), 'utf8');
}

function resolvePublicKey(publicKey) {
  const key = publicKey instanceof crypto.KeyObject ? publicKey : crypto.createPublicKey(publicKey);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Critical workflow proof key must be Ed25519.');
  return key;
}

function assertKid(value) {
  const kid = String(value || '').trim();
  if (!kid || kid.length > 128) throw new Error('Critical workflow proof key id must be a non-empty string of at most 128 characters.');
  return kid;
}

export function buildCriticalWorkflowProof({
  result,
  workflowConfig,
  generatedAt = new Date().toISOString()
} = {}) {
  if (!result || typeof result !== 'object') throw new Error('Critical workflow proof requires a scan result.');
  const safeResult = sanitizeEvidencePayload('critical-workflow-proof.source-result', result);
  const safeWorkflowConfig = sanitizeEvidencePayload('critical-workflow-proof.workflow-config', workflowConfig);
  const workflows = normalizeCriticalWorkflows(safeWorkflowConfig);
  if (!workflows.length) throw new Error('Critical workflow proof requires at least one configured workflow.');

  const snapshot = buildRegressionSnapshot(safeResult);
  const observation = evaluateCriticalWorkflowRun(snapshot, workflows);

  const policySha256 = sha256(canonicalize(workflows));
  return {
    schema: CRITICAL_WORKFLOW_PROOF_SCHEMA,
    generatedAt,
    source: {
      runId: snapshot.runId,
      repositoryHead: snapshot.repositoryHead
    },
    policy: {
      sha256: policySha256,
      workflowCount: workflows.length,
      stepCount: workflows.reduce((count, workflow) => count + workflow.steps.length, 0)
    },
    workflow: workflows.map(workflow => ({
      id: workflow.id,
      label: workflow.label,
      steps: workflow.steps.map(step => ({
        id: step.id,
        label: step.label,
        persona: step.persona,
        action: step.action,
        expectedDestination: step.expectedDestination,
        expectedDestinationMode: step.expectedDestinationMode
      }))
    })),
    observation
  };
}

export function signCriticalWorkflowProof(proof, { privateKey = null, signer = null, kid = null } = {}) {
  const keyId = assertKid(kid || signer?.kid);
  let signature = signer?.sign
    ? signer.sign(signingBytes(proof))
    : crypto.sign(null, signingBytes(proof), privateKey);
  if (signature instanceof Uint8Array || Buffer.isBuffer(signature)) {
    signature = Buffer.from(signature).toString('base64url');
  }
  const encoded = String(signature || '');

  if (!/^[A-Za-z0-9_-]{86}$/.test(encoded)) {
    throw new Error('Critical workflow proof signer must return an Ed25519 signature.');
  }

  return {
    ...proof,
    publisherSignature: {
      schema: CRITICAL_WORKFLOW_SIGNATURE_SCHEMA,
      algorithm: CRITICAL_WORKFLOW_SIGNATURE_ALGORITHM,
      kid: keyId,
      signature: encoded
    }
  };
}

export function verifyCriticalWorkflowProof(proof, { publicKeys = null } = {}) {
  const signature = proof?.publisherSignature;
  if (!signature) return { valid:false, authenticated:false, kid:null, reason:'publisher-signature-missing' };
  if (signature.schema !== CRITICAL_WORKFLOW_SIGNATURE_SCHEMA || signature.algorithm !== CRITICAL_WORKFLOW_SIGNATURE_ALGORITHM) {
    return { valid:false, authenticated:false, kid:signature.kid || null, reason:'publisher-signature-contract-invalid' };
  }

  const kid = String(signature.kid || '');
  const raw = Buffer.from(String(signature.signature || ''), 'base64url');
  if (raw.length !== 64) return { valid:false, authenticated:false, kid:kid || null, reason:'publisher-signature-length-invalid' };

  const candidate = typeof publicKeys === 'string'
    ? publicKeys
    : (publicKeys && typeof publicKeys === 'object' ? publicKeys[kid] : null);
  if (!candidate) return { valid:false, authenticated:false, kid:kid || null, reason:'publisher-public-key-unavailable' };

  try {
    const valid = crypto.verify(null, signingBytes(proof), resolvePublicKey(candidate), raw);
    return { valid, authenticated:valid, kid:kid || null, reason:valid ? null : 'publisher-signature-invalid' };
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

export async function writeCriticalWorkflowProof(filePath, proof) {
  const safeProof = sanitizeEvidencePayload('critical-workflow-proof.write', proof);
  if (JSON.stringify(safeProof) !== JSON.stringify(proof)) {
    throw new Error('Critical workflow proof contains unsanitized payload data; rebuild and sign the sanitized proof before persistence.');
  }
  const resolved = path.resolve(filePath);
  await fs.mkdir(path.dirname(resolved), {recursive:true});
  await fs.writeFile(resolved, JSON.stringify(proof, null, 2) + '\n');
  return resolved;
}

export async function readCriticalWorkflowProof(filePath) {
  return JSON.parse(await fs.readFile(path.resolve(filePath), 'utf8'));
}

export async function publishCriticalWorkflowProof({
  bundleDir,
  workflowConfig,
  publicKeys = null,
  signer = null,
  generatedAt = new Date().toISOString()
} = {}) {
  if (!bundleDir) throw new Error('Critical workflow proof publishing requires an authenticated evidence bundle.');
  const resolvedBundle = path.resolve(bundleDir);
  const manifest = JSON.parse(await fs.readFile(path.join(resolvedBundle, 'manifest.json'), 'utf8'));
  const result = JSON.parse(await fs.readFile(path.join(resolvedBundle, 'result.json'), 'utf8'));
  const evidenceVerification = await verifyEvidenceBundle(resolvedBundle, {
    publicKeys: publicKeys || await loadEvidencePublisherPublicKeys({kid:manifest.publisherSignature?.kid}),
    requireSignature: true
  });
  if (!evidenceVerification.authenticated) {
    throw new Error(
      'Source evidence bundle is not publisher-authenticated: ' +
      (evidenceVerification.failures || []).join('; ')
    );
  }

  const proof = buildCriticalWorkflowProof({result, workflowConfig, generatedAt});
  const proofSigner = signer || await loadEvidencePublisherSigner();
  if (!proofSigner) throw new Error('Critical workflow proof publishing requires an evidence publisher signing key at runtime.');
  return signCriticalWorkflowProof(proof, {signer:proofSigner});
}

export async function verifyStoredCriticalWorkflowProof(filePath, { publicKeys = null } = {}) {
  const proof = await readCriticalWorkflowProof(filePath);
  const keys = publicKeys || await loadEvidencePublisherPublicKeys({kid:proof.publisherSignature?.kid});
  return {proof, verification:verifyCriticalWorkflowProof(proof,{publicKeys:keys})};
}
