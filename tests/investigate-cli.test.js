import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import crypto from 'crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));

test('CLI investigate subcommand produces REFUTED outcome with authenticated evidence and causal bridge', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'witness-investigate-cli-test-'));
  const srcDir = join(__dirname, '..', 'src');
  try {
    // Generate key pair
    const keyPair = crypto.generateKeyPairSync('ed25519');
    const privateKey = keyPair.privateKey;
    const publicKey = keyPair.publicKey;
    const publicKeyPEM = publicKey.export({type: 'spki', format: 'pem'});
    await writeFile(join(tmpDir, 'private_key.pem'), privateKey.export({type: 'pkcs8', format: 'pem'}));
    await writeFile(join(tmpDir, 'public_key.pem'), publicKeyPEM);

    // Create signed evidence bundle with evidence and result digests
    const { signEvidenceManifest } = await import(`${srcDir}/evidence-signing.js`);
    // Create evidence.jsonl (empty)
    await writeFile(join(tmpDir, 'evidence.jsonl'), '');
    // Create result.json (empty)
    await writeFile(join(tmpDir, 'result.json'), '');
    // Compute evidence digest
    const evidenceRaw = await readFile(join(tmpDir, 'evidence.jsonl'), 'utf8');
    const evidenceSha256 = crypto.createHash('sha256').update(evidenceRaw).digest('hex');
    // Compute result digest
    const resultRaw = await readFile(join(tmpDir, 'result.json'), 'utf8');
    const resultSha256 = crypto.createHash('sha256').update(resultRaw).digest('hex');
    // Create manifest
    const manifest = {
      schema: 'witness-evidence.v1',
      createdAt: new Date().toISOString(),
      meta: { test: 'test' },
      entries: 0,
      headHash: '0'.repeat(64),
      evidenceSha256: evidenceSha256,
      resultSha256: resultSha256
    };
    // Sign the manifest
    const signature = signEvidenceManifest(manifest, { privateKey, kid: 'test-key' });
    // Write manifest.json
    await writeFile(join(tmpDir, 'manifest.json'), JSON.stringify({ ...manifest, publisherSignature: signature }, null, 2));

    // Create public key JSON for verification
    await writeFile(join(tmpDir, 'publickey.json'), JSON.stringify({ 'test-key': publicKeyPEM }, null, 2));

    // Create baseline, current-result, changed-files
    await writeFile(join(tmpDir, 'baseline.json'), '{}');
    await writeFile(join(tmpDir, 'current-result.json'), '{}');
    await writeFile(join(tmpDir, 'changed-files.txt'), ''); // empty

    // Create causal bridge file showing no change in outcome (sufficiently verified for refutation)
    const causalBridge = JSON.stringify({
      schema: 'witness-causal-evidence-bridge.v1',
      causal: false,
      causalClaim: 'historical-correlation-only',
      evidenceRefs: [],
      status: 'historical-and-counterfactual-aligned',
      historicalAlignment: {
        transitionObserved: true,
        baselineMatchesHistoricalGood: true,
        counterfactualMatchesHistoricalBad: true,
        aligned: true,
        historicalPlanId: 'test-plan',
        goodRevision: 'abc123',
        badRevision: 'def456'
      },
      boundedSafeIntervention: true,
      comparison: {
        changedOutcome: false,
        causalSupport: false,
        evidenceLevel: 'observed'
      }
    }, null, 2);
    await writeFile(join(tmpDir, 'causalbridge.json'), causalBridge);

    // Run the CLI investigate command
    const cliPath = join(__dirname, '..', 'bin', 'witness.js');
    const outputPath = join(tmpDir, 'investigation.json');
    execSync(
      `node ${cliPath} proof investigate ` +
      `--evidence-dir ${tmpDir} ` +
      `--question 'Is there a behavioral regression?' ` +
      `--baseline ${join(tmpDir, 'baseline.json')} ` +
      `--current-result ${join(tmpDir, 'current-result.json')} ` +
      `--changed-files ${join(tmpDir, 'changed-files.txt')} ` +
      `--evidence-public-key ${join(tmpDir, 'publickey.json')} ` +
      `--causal-bridge ${join(tmpDir, 'causalbridge.json')} ` +
      `--output ${outputPath}`,
      { stdio: 'ignore' }
    );

    // Check the output
    const output = await readFile(outputPath, 'utf8');
    const investigation = JSON.parse(output);
    assert.strictEqual(investigation.outcome.classification, 'REFUTED');
    assert.ok(investigation.outcome.conclusion.includes('refutes the hypothesis'));
  } finally {
    // Clean up
    await rm(tmpDir, { recursive: true, force: true });
  }
});