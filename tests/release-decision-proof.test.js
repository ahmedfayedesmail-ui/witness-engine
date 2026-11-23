import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  buildReleaseDecisionProof,
  createReleaseDecisionSigningBytes,
  signReleaseDecisionProof,
  verifyReleaseDecisionProof,
  writeReleaseDecisionProof,
  readReleaseDecisionProof,
  loadReleaseDecisionSigner
} from '../src/release-decision-proof.js';

function resultFixture() {
  return {
    runId: 'run-decision-001',
    repository: {git: {head: 'abc123def456'}},
    regressionMemory: {
      authorizationRegressions: [{
        code: 'REGRESSION-AUTHZ-001',
        severity: 'high',
        persona: 'guest',
        route: '/admin'
      }],
      criticalWorkflowRegressions: [],
      behaviorDrifts: []
    }
  };
}

function gateFixture(status = 'FAIL') {
  return {
    schema: 'witness-release-gate.v1',
    status,
    mode: 'strict',
    reasons: status === 'PASS' ? [] : ['1 confirmed authorization regression(s) detected by Regression Memory'],
    metrics: {
      highConfirmed: 1,
      mediumConfirmed: 0,
      logicConfirmed: 0,
      blocked: 0,
      routeCoverage: null,
      authorizationRegressions: status === 'PASS' ? 0 : 1,
      criticalWorkflowRegressions: 0,
      behaviorDrifts: 0
    },
    policy: {
      highAlwaysFail: true,
      logicContradictionsAlwaysFail: true,
      authorizationRegressionsAlwaysFail: true,
      criticalWorkflowRegressionsAlwaysFail: true,
      mediumFailsOnlyWhenEnabled: true,
      blockedAlwaysBlock: true,
      minRouteCoverage: null
    }
  };
}

test('release decision proof contains source, policy, exact regressions and BLOCK decision', async () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const unsigned = buildReleaseDecisionProof({
    result: resultFixture(),
    gate: gateFixture('FAIL'),
    enforcement: {
      mode: 'strict',
      decision: 'BLOCK',
      blocked: true
    },
    license: {
      plan: 'enterprise-shield',
      licenseId: 'lic-enterprise-001',
      kid: 'license-key-001',
      repoUrl: 'https://github.com/example/acme-app'
    },
    strict: true
  });

  assert.equal(unsigned.schema, 'witness-release-decision.v1');
  assert.equal(unsigned.source.runId, 'run-decision-001');
  assert.equal(unsigned.source.repositoryHead, 'abc123def456');
  assert.equal(unsigned.decision, 'BLOCK');
  assert.equal(unsigned.regressions.authorization.length, 1);
  assert.equal(unsigned.regressions.authorization[0].code, 'REGRESSION-AUTHZ-001');

  const signed = await signReleaseDecisionProof(unsigned, {privateKey, kid: 'decision-key'});
  const publicPem = publicKey.export({type: 'spki', format: 'pem'});
  const verification = verifyReleaseDecisionProof(signed, {
    publicKeys: {'decision-key': publicPem}
  });

  assert.equal(verification.valid, true);
  assert.equal(verification.authenticated, true);
  assert.equal(Buffer.from(signed.publisherSignature.signature, 'base64url').length, 64);
  assert.equal(
    crypto.verify(
      null,
      createReleaseDecisionSigningBytes(signed),
      publicKey,
      Buffer.from(signed.publisherSignature.signature, 'base64url')
    ),
    true
  );
});

test('release decision proof fails closed on tampering', async () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const signed = await signReleaseDecisionProof(
    buildReleaseDecisionProof({
      result: resultFixture(),
      gate: gateFixture('FAIL'),
      enforcement: {mode: 'strict', decision: 'BLOCK', blocked: true},
      strict: true
    }),
    {privateKey, kid: 'decision-key'}
  );

  signed.decision = 'PASS';
  const publicPem = publicKey.export({type: 'spki', format: 'pem'});
  const verification = verifyReleaseDecisionProof(signed, {
    publicKeys: {'decision-key': publicPem}
  });

  assert.equal(verification.valid, false);
  assert.equal(verification.reason, 'publisher-signature-invalid');
});

test('release decision proof names the evidence bundle it was made over', async () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const publicKeys = {'decision-key': publicKey.export({type:'spki', format:'pem'})};
  const evidence = {evidenceSha256: 'a'.repeat(64), resultSha256: 'b'.repeat(64)};
  const build = (options = {}) => buildReleaseDecisionProof({
    result: resultFixture(),
    gate: gateFixture('FAIL'),
    enforcement: {mode: 'strict', decision: 'BLOCK', blocked: true},
    strict: true,
    ...options
  });

  const signed = await signReleaseDecisionProof(build({evidence}), {privateKey, kid: 'decision-key'});
  assert.deepEqual(signed.source, {runId: 'run-decision-001', repositoryHead: 'abc123def456', ...evidence});
  assert.equal(verifyReleaseDecisionProof(signed, {publicKeys}).valid, true);

  // The signature covers the digests: re-pointing the decision at another result breaks it.
  const repointed = {...signed, source: {...signed.source, resultSha256: 'c'.repeat(64)}};
  assert.equal(verifyReleaseDecisionProof(repointed, {publicKeys}).reason, 'publisher-signature-invalid');

  for (const bad of [
    {evidenceSha256: 'a'.repeat(64)},
    {evidenceSha256: 'A'.repeat(64), resultSha256: 'b'.repeat(64)},
    {evidenceSha256: 'a'.repeat(63), resultSha256: 'b'.repeat(64)}
  ]) {
    assert.throws(() => build({evidence: bad}), /evidenceSha256 and resultSha256/);
  }

  // A signed decision that names one digest, or a malformed one, fails verification.
  for (const source of [
    {...signed.source, resultSha256: undefined},
    {...signed.source, evidenceSha256: 'not-a-digest'}
  ]) {
    const proof = await signReleaseDecisionProof(JSON.parse(JSON.stringify({...build(), source})), {privateKey, kid: 'decision-key'});
    assert.equal(verifyReleaseDecisionProof(proof, {publicKeys}).reason, 'schema-invalid');
  }

  // Decisions written before the digests were recorded name neither, and still verify.
  const legacy = await signReleaseDecisionProof(build(), {privateKey, kid: 'decision-key'});
  assert.deepEqual(Object.keys(legacy.source), ['runId', 'repositoryHead']);
  assert.equal(verifyReleaseDecisionProof(legacy, {publicKeys}).valid, true);
});

test('dedicated release decision signer reads the requested Ed25519 private key file', async () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-release-decision-signer-'));
  const keyFile = path.join(dir, 'decision-private.pem');
  try {
    await fs.writeFile(keyFile, privateKey.export({type:'pkcs8',format:'pem'}), {mode:0o600});
    const signer = await loadReleaseDecisionSigner({filePath:keyFile, kid:'decision-key'});
    assert.equal(signer.kid, 'decision-key');
    const proof = buildReleaseDecisionProof({
      result: resultFixture(),
      gate: gateFixture('FAIL'),
      enforcement: {mode:'strict', decision:'BLOCK', blocked:true},
      strict:true
    });
    const signed = await signReleaseDecisionProof(proof, {signer});
    const verification = verifyReleaseDecisionProof(signed, {
      publicKeys: {'decision-key': publicKey.export({type:'spki',format:'pem'})}
    });
    assert.equal(verification.valid, true);
    assert.equal(verification.authenticated, true);
  } finally {
    await fs.rm(dir, {recursive:true, force:true});
  }
});

test('signed release decision remains verifiable after JSON round-trip', async () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const unsigned = buildReleaseDecisionProof({
    result: resultFixture(),
    gate: gateFixture('FAIL'),
    enforcement: {mode:'strict', decision:'BLOCK', blocked:true},
    strict:true
  });
  const signed = await signReleaseDecisionProof(unsigned, {privateKey, kid:'roundtrip-key'});
  const reloaded = JSON.parse(JSON.stringify(signed));
  const verification = verifyReleaseDecisionProof(reloaded, {
    publicKeys: {'roundtrip-key': publicKey.export({type:'spki',format:'pem'})}
  });
  assert.equal(verification.valid, true);
  assert.equal(verification.authenticated, true);
});

test('release decision proof persists exact signed JSON for audit retrieval', async () => {
  const {privateKey} = crypto.generateKeyPairSync('ed25519');
  const signed = await signReleaseDecisionProof(
    buildReleaseDecisionProof({
      result: {...resultFixture(), regressionMemory: {authorizationRegressions: [], criticalWorkflowRegressions: [], behaviorDrifts: []}},
      gate: gateFixture('PASS'),
      enforcement: {mode: 'strict', decision: 'ALLOW', blocked: false},
      strict: true
    }),
    {privateKey, kid: 'decision-key'}
  );

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-release-decision-'));
  const file = path.join(dir, 'decision.json');
  try {
    await writeReleaseDecisionProof(file, signed);
    const read = await readReleaseDecisionProof(file);
    assert.deepEqual(read, signed);
    assert.equal(read.decision, 'PASS');
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});
