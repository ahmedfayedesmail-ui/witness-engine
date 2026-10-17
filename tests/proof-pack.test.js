import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProofPack, writeProofPack, readProofPack, verifyProofPack } from '../src/proof-pack.js';
import { createEvidenceStore } from '../src/evidence.js';
import { spawn } from 'node:child_process';

test('proof pack creation and verification', async () => {
  const evidenceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-evidence-'));
  const packDir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-pack-'));

  // Create an evidence store
  const store = await createEvidenceStore(evidenceDir, { test: true });
  await store.append('alpha', { x: 1 });
  await store.append('beta', { x: 2 });
  await store.finalize();

  // Create a proof pack from the evidence directory
  const proofPack = await createProofPack(evidenceDir, {
    additionalArtifacts: [] // No additional artifacts for simplicity
  });

  // Write the proof pack to the pack directory
  await writeProofPack(proofPack, packDir);

  // Read the proof pack back
  const readPack = await readProofPack(packDir);

  // Verify the read pack
  const verification = await verifyProofPack(readPack);
  if (!verification.valid) {
    console.error('Verification failed:', verification);
  }
  assert.equal(verification.valid, true);
  assert.equal(verification.schemaValid, true);
  assert.equal(verification.provenanceValid, true);
  assert.equal(verification.evidenceValid, true);
  assert.equal(verification.artifactsValid, true);
  // Signature may not be present if no signing key is configured, but that's okay for this test
  // We'll just check that the verification didn't fail due to missing signature when not required
  // If signature is required but not present, that would be a failure, but we are not requiring it.
  // So we expect no failures related to missing signature when not required.
  const signatureFailures = verification.failures.filter(f => f.includes('signature'));
  assert.equal(signatureFailures.length, 0, `Unexpected signature failures: ${signatureFailures.join(', ')}`);
});

test('proof pack verification fails with invalid schema', async () => {
  const invalidPack = {
    schema: 'invalid-schema',
    version: '1.0.0',
    createdAt: new Date().toISOString(),
    provenance: {},
    evidence: {
      schema: 'witness-evidence.v1',
      entries: 0,
      headHash: '0'.repeat(64),
      evidenceSha256: '0'.repeat(64),
      evidenceCount: 0
    },
    artifacts: {},
    signature: null
  };

  const verification = await verifyProofPack(invalidPack);
  assert.equal(verification.valid, false);
  assert.equal(verification.schemaValid, false);
  assert.ok(verification.failures.length > 0);
});

test('proof pack verification fails with missing evidence section', async () => {
  const invalidPack = {
    schema: 'witness-proof-pack.v1',
    version: '1.0.0',
    createdAt: new Date().toISOString(),
    provenance: {},
    // missing evidence section
    artifacts: {},
    signature: null
  };

  const verification = await verifyProofPack(invalidPack);
  assert.equal(verification.valid, false);
  assert.equal(verification.evidenceValid, false);
  assert.ok(verification.failures.length > 0);
});

test('readProofPack throws for non-existent directory', async () => {
  const nonExistentDir = path.join(os.tmpdir(), 'non-existent-proof-pack');
  await assert.rejects(
    () => readProofPack(nonExistentDir),
    /Failed to read proof pack/
  );
});

test('writeProofPack throws for invalid proof pack', async () => {
  const invalidPack = {}; // missing required fields
  const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-output-'));
  await assert.rejects(
    () => writeProofPack(invalidPack, outputDir),
    /Cannot write invalid proof pack/
  );
});

test('CLI proof pack create, info, verify', async () => {
  const evidenceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-evidence-cli-'));
  const packDir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-pack-cli-'));

  // Create an evidence store
  const store = await createEvidenceStore(evidenceDir, { test: true });
  await store.append('alpha', { x: 1 });
  await store.append('beta', { x: 2 });
  await store.finalize();

  // CLI create
  const createResult = await new Promise((resolve, reject) => {
    const child = spawn('node', ['./bin/witness.js', 'proof', 'pack', 'create', '--evidence-dir', evidenceDir, '--output', packDir], {
      cwd: process.cwd()
    });
    let output = '';
    let errorOutput = '';
    child.stdout.on('data', (data) => { output += data; });
    child.stderr.on('data', (data) => { errorOutput += data; });
    child.on('close', (code) => { resolve({ code, output, errorOutput }); });
    child.on('error', reject);
  });

  assert.equal(createResult.code, 0, `CLI create failed: ${createResult.errorOutput}`);
  // Check that the pack directory contains manifest.json
  const manifestExists = await fs.access(path.join(packDir, 'manifest.json')).then(() => true).catch(() => false);
  assert.equal(manifestExists, true, 'Manifest file not found after CLI create');

  // CLI info
  const infoResult = await new Promise((resolve, reject) => {
    const child = spawn('node', ['./bin/witness.js', 'proof', 'pack', 'info', '--pack', packDir], {
      cwd: process.cwd()
    });
    let output = '';
    let errorOutput = '';
    child.stdout.on('data', (data) => { output += data; });
    child.stderr.on('data', (data) => { errorOutput += data; });
    child.on('close', (code) => { resolve({ code, output, errorOutput }); });
    child.on('error', reject);
  });

  assert.equal(infoResult.code, 0, `CLI info failed: ${infoResult.errorOutput}`);
  // Parse the output as JSON to ensure it's valid
  let infoJson;
  try {
    infoJson = JSON.parse(infoResult.output);
  } catch (err) {
    assert.fail(`CLI info output is not valid JSON: ${infoResult.output}`);
  }
  assert.equal(infoJson.schema, 'witness-proof-pack.v1');

  // CLI verify (without requiring signature)
  const verifyResult = await new Promise((resolve, reject) => {
    const child = spawn('node', ['./bin/witness.js', 'proof', 'pack', 'verify', '--pack', packDir], {
      cwd: process.cwd()
    });
    let output = '';
    let errorOutput = '';
    child.stdout.on('data', (data) => { output += data; });
    child.stderr.on('data', (data) => { errorOutput += data; });
    child.on('close', (code) => { resolve({ code, output, errorOutput }); });
    child.on('error', reject);
  });

  assert.equal(verifyResult.code, 0, `CLI verify failed: ${verifyResult.errorOutput}`);
  // Parse the output as JSON
  let verifyJson;
  try {
    verifyJson = JSON.parse(verifyResult.output);
  } catch (err) {
    assert.fail(`CLI verify output is not valid JSON: ${verifyResult.output}`);
  }
  assert.equal(verifyJson.valid, true);

  // CLI verify with --require-signature should fail because we haven't configured a signing key
  const verifyRequireSigResult = await new Promise((resolve, reject) => {
    const child = spawn('node', ['./bin/witness.js', 'proof', 'pack', 'verify', '--pack', packDir, '--require-signature'], {
      cwd: process.cwd()
    });
    let output = '';
    let errorOutput = '';
    child.stdout.on('data', (data) => { output += data; });
    child.stderr.on('data', (data) => { errorOutput += data; });
    child.on('close', (code) => { resolve({ code, output, errorOutput }); });
    child.on('error', reject);
  });

  // This should fail (exit code 1) because signature is required but not present
  assert.notEqual(verifyRequireSigResult.code, 0, 'CLI verify with --require-signature should fail when no signature is present');
  // Parse the output as JSON
  let verifyRequireSigJson;
  try {
    verifyRequireSigJson = JSON.parse(verifyRequireSigResult.output);
  } catch (err) {
    // If it's not JSON, that's okay too; we just know it failed
  }
  // If it is JSON, check that valid is false
  if (verifyRequireSigJson && typeof verifyRequireSigJson === 'object') {
    assert.equal(verifyRequireSigJson.valid, false, 'Expected verification to be invalid when signature is required but missing');
  }
});

// Test CLI create with missing evidence dir
test('CLI proof pack create fails with missing evidence dir', async () => {
  const packDir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-pack-cli-missing-'));
  const result = await new Promise((resolve, reject) => {
    const child = spawn('node', ['./bin/witness.js', 'proof', 'pack', 'create', '--evidence-dir', '/non/existent/dir', '--output', packDir], {
      cwd: process.cwd()
    });
    let output = '';
    let errorOutput = '';
    child.stdout.on('data', (data) => { output += data; });
    child.stderr.on('data', (data) => { errorOutput += data; });
    child.on('close', (code) => { resolve({ code, output, errorOutput }); });
    child.on('error', reject);
  });
  assert.notEqual(result.code, 0, 'CLI create should fail with non-existent evidence dir');
});

// Test CLI verify with non-existent pack
test('CLI proof pack verify fails with non-existent pack', async () => {
  const result = await new Promise((resolve, reject) => {
    const child = spawn('node', ['./bin/witness.js', 'proof', 'pack', 'verify', '--pack', '/non/existent/pack'], {
      cwd: process.cwd()
    });
    let output = '';
    let errorOutput = '';
    child.stdout.on('data', (data) => { output += data; });
    child.stderr.on('data', (data) => { errorOutput += data; });
    child.on('close', (code) => { resolve({ code, output, errorOutput }); });
    child.on('error', reject);
  });
  assert.notEqual(result.code, 0, 'CLI verify should fail with non-existent pack');
});