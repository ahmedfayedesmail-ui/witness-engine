import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { readPublicProof, verifyPublicProof } from '../src/public-proof-feed.js';
import { verifyCriticalWorkflowProof } from '../src/critical-workflow-proof.js';

const root = path.resolve(process.cwd());
const siteDir = path.join(root, 'site');
const outputFile = path.join(siteDir, 'witness-public-proof.json');
const criticalWorkflowOutputFile = path.join(siteDir, 'witness-critical-workflow.json');

function required(name) {
  const value = process.env[name];
  if (typeof value !== 'string' || !value.trim()) throw new Error('Missing required Vercel proof input: ' + name);
  return value.trim();
}

async function readJsonText() {
  const direct = process.env.WITNESS_PUBLIC_PROOF_JSON;
  if (direct && direct.trim()) return direct.trim();
  const file = process.env.WITNESS_PUBLIC_PROOF_FILE;
  if (file && file.trim()) return await fs.readFile(path.resolve(root, file.trim()), 'utf8');
  const url = process.env.WITNESS_PUBLIC_PROOF_URL;
  if (url && url.trim()) {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'https:') throw new Error('WITNESS_PUBLIC_PROOF_URL must use HTTPS.');
    const response = await fetch(parsed, { redirect: 'error' });
    if (!response.ok) throw new Error('Public proof source returned HTTP ' + response.status + '.');
    return await response.text();
  }
  throw new Error('Provide WITNESS_PUBLIC_PROOF_JSON, WITNESS_PUBLIC_PROOF_FILE, or WITNESS_PUBLIC_PROOF_URL for the Vercel build.');
}

async function readPublicKey() {
  const file = process.env.WITNESS_PUBLIC_PROOF_PUBLIC_KEY_FILE;
  if (file && file.trim()) return await fs.readFile(path.resolve(root, file.trim()), 'utf8');
  return required('WITNESS_PUBLIC_PROOF_PUBLIC_KEY').replace(/\\n/g, '\n');
}

const proof = JSON.parse(await readJsonText());
const publicKey = await readPublicKey();
const verification = verifyPublicProof(proof, { publicKeys: publicKey });
if (!verification.valid) throw new Error('Public proof signature verification failed: ' + (verification.reason || 'invalid-signature'));
if (proof.schema !== 'witness-public-proof.v1') throw new Error('Unexpected public proof schema.');
if (!proof.source || !proof.source.runId || !proof.source.repositoryHead || !proof.source.evidenceSha256 || !proof.source.evidencePublisherSignature) {
  throw new Error('Public proof is missing source provenance.');
}
const expectedHead = String(process.env.VERCEL_GIT_COMMIT_SHA || process.env.WITNESS_PUBLIC_PROOF_EXPECTED_HEAD || '').trim();
if (!/^[0-9a-f]{40}$/i.test(expectedHead)) {
  throw new Error('Public proof release binding requires VERCEL_GIT_COMMIT_SHA or WITNESS_PUBLIC_PROOF_EXPECTED_HEAD.');
}
if (proof.source.repositoryHead.toLowerCase() !== expectedHead.toLowerCase()) {
  throw new Error('Public proof release binding mismatch: proof revision does not match this WITNESS build revision.');
}

await fs.mkdir(siteDir, { recursive: true });
await fs.writeFile(outputFile, JSON.stringify(proof, null, 2) + '\n', { mode: 0o644 });

let criticalWorkflow = null;
const criticalWorkflowRaw = process.env.WITNESS_CRITICAL_WORKFLOW_JSON;
if (criticalWorkflowRaw && criticalWorkflowRaw.trim()) {
  const workflowPublicKey = process.env.WITNESS_CRITICAL_WORKFLOW_PUBLIC_KEY
    ? process.env.WITNESS_CRITICAL_WORKFLOW_PUBLIC_KEY.replace(/\\n/g, '\n')
    : null;
  const workflowPublicKeyFile = process.env.WITNESS_CRITICAL_WORKFLOW_PUBLIC_KEY_FILE;
  const resolvedWorkflowKey = workflowPublicKeyFile
    ? await fs.readFile(path.resolve(root, workflowPublicKeyFile.trim()), 'utf8')
    : workflowPublicKey;

  if (!resolvedWorkflowKey) {
    throw new Error('WITNESS_CRITICAL_WORKFLOW_PUBLIC_KEY or WITNESS_CRITICAL_WORKFLOW_PUBLIC_KEY_FILE is required when WITNESS_CRITICAL_WORKFLOW_JSON is provided.');
  }

  criticalWorkflow = JSON.parse(criticalWorkflowRaw);
  const workflowVerification = verifyCriticalWorkflowProof(criticalWorkflow, { publicKeys: resolvedWorkflowKey });
  if (!workflowVerification.valid) {
    throw new Error('Critical workflow proof signature verification failed: ' + (workflowVerification.reason || 'invalid-signature'));
  }
  if (criticalWorkflow.schema !== 'witness-critical-workflow-proof.v1') {
    throw new Error('Unexpected critical workflow proof schema.');
  }
  if (!criticalWorkflow.source?.runId || criticalWorkflow.source.runId !== proof.source.runId) {
    throw new Error('Critical workflow proof source run must match the public proof source run.');
  }

  await fs.writeFile(criticalWorkflowOutputFile, JSON.stringify(criticalWorkflow, null, 2) + '\n', { mode: 0o644 });
}

console.log(JSON.stringify({
  ok: true, outputFile, schema: proof.schema, sourceRunId: proof.source.runId, sourceRepositoryHead: proof.source.repositoryHead, expectedBuildHead: expectedHead,
  evidenceSha256Present: Boolean(proof.source.evidenceSha256),
  publisherSignatureVerified: verification.valid,
  metrics: proof.metrics,
  criticalWorkflow: criticalWorkflow ? {
    outputFile: criticalWorkflowOutputFile,
    schema: criticalWorkflow.schema,
    sourceRunId: criticalWorkflow.source.runId,
    status: criticalWorkflow.observation?.status || 'UNKNOWN',
    publisherSignatureVerified: true
  } : null
}, null, 2));