import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  buildCriticalWorkflowProof,
  signCriticalWorkflowProof,
  verifyCriticalWorkflowProof
} from '../src/critical-workflow-proof.js';

test('critical workflow proof is signed and independently verifiable', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const result = {
    runId: 'run-1',
    repository: { git: { head: 'abc123' } },
    authorization: { origin: 'https://example.test' },
    pages: [{
      persona: 'guest',
      url: 'https://example.test/refund',
      state: 'forbidden',
      text: 'Access denied',
      transitions: []
    }],
    findings: []
  };
  const workflowConfig = {
    schema: 'witness-critical-workflows.v1',
    workflows: [{
      id: 'refund-boundary',
      label: 'Refund boundary',
      steps: [{
        id: 'guest-refund',
        label: 'Guest remains blocked',
        persona: 'guest',
        route: '/refund',
        expectedStates: ['forbidden', 'auth-required']
      }]
    }]
  };

  const proof = buildCriticalWorkflowProof({ result, workflowConfig });
  const signed = signCriticalWorkflowProof(proof, {
    privateKey,
    kid: 'publisher-test'
  });
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  const verification = verifyCriticalWorkflowProof(signed, { publicKeys: { 'publisher-test': pem } });

  assert.equal(verification.valid, true);
  assert.equal(signed.source.runId, 'run-1');
  assert.equal(signed.policy.workflowCount, 1);
  assert.equal(signed.observation.status, 'PASS');
  assert.equal(signed.observation.steps[0].status, 'EXPECTED');
});

test('critical workflow proof rejects tampering', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const proof = buildCriticalWorkflowProof({
    result: {
      runId: 'run-2',
      repository: { git: { head: 'def456' } },
      authorization: { origin: 'https://example.test' },
      pages: [{
        persona: 'guest',
        url: 'https://example.test/refund',
        state: 'forbidden',
        text: 'Access denied',
        transitions: []
      }],
      findings: []
    },
    workflowConfig: {
      workflows: [{
        id: 'refund-boundary',
        steps: [{
          id: 'guest-refund',
          persona: 'guest',
          route: '/refund',
          expectedStates: ['forbidden']
        }]
      }]
    }
  });
  const signed = signCriticalWorkflowProof(proof, { privateKey, kid: 'publisher-test' });
  signed.observation.status = 'DEVIATION';
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  const verification = verifyCriticalWorkflowProof(signed, { publicKeys: { 'publisher-test': pem } });
  assert.equal(verification.valid, false);
  assert.equal(verification.reason, 'publisher-signature-invalid');
});
