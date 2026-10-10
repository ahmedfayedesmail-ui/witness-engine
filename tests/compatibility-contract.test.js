import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  COMPATIBILITY_MATRIX_SCHEMA,
  REQUIRED_COMPATIBILITY_TARGETS,
  validateCompatibilityMatrix,
  getCompatibilityCategory,
  isEvidenceBackedStatus,
  auditCompatibilityEvidence,
  validateCompatibilityEvidence
} from '../src/compatibility-contract.js';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

async function loadMatrix() {
  return JSON.parse(await fs.readFile(path.join(ROOT, 'docs', 'compatibility-matrix.v1.json'), 'utf8'));
}

async function loadEvidence() {
  return JSON.parse(await fs.readFile(path.join(ROOT, 'docs', 'compatibility-evidence', 'frameworks-v1.json'), 'utf8'));
}

function smallMatrix(categories) {
  return {
    schema: COMPATIBILITY_MATRIX_SCHEMA,
    policy: 'measured-envelope',
    categories
  };
}

function directRecord(id, overrides = {}) {
  return {
    id,
    framework: 'Synthetic fixture',
    status: 'PASS',
    evidence: 'synthetic-certificate-v1',
    repoOrigin: 'http://127.0.0.1:4310',
    servedUrl: 'http://127.0.0.1:4310/',
    scan: 'WITNESS witness-scan.v5',
    witnessCommit: 'a'.repeat(40),
    measuredAt: '2026-10-10T00:00:00.000Z',
    runId: 'synthetic-run-' + id,
    evidenceSha256: 'b'.repeat(64),
    summary: {pagesVisited: 1, routesDiscovered: 1, confirmedFindings: 0},
    ...overrides
  };
}

function ciReference(categoryId, overrides = {}) {
  return {
    kind: 'github-actions-artifact',
    repositoryFullName: 'example/witness',
    runId: '12345',
    runUrl: 'https://github.com/example/witness/actions/runs/12345',
    sourceCommit: 'a'.repeat(40),
    jobId: '67890',
    jobName: 'compatibility-matrix',
    jobUrl: 'https://github.com/example/witness/actions/runs/12345/job/67890',
    artifactId: '99123',
    artifactName: 'witness-compatibility-matrix',
    artifactUrl: 'https://github.com/example/witness/actions/runs/12345/artifacts/99123',
    artifactSha256: 'c'.repeat(64),
    caseId: categoryId,
    caseStatus: 'PASS',
    ...overrides
  };
}

test('compatibility matrix is schema-valid and includes the complete requested target envelope', async () => {
  const matrix = await loadMatrix();
  const result = validateCompatibilityMatrix(matrix);
  assert.equal(matrix.schema, COMPATIBILITY_MATRIX_SCHEMA);
  assert.equal(result.valid, true);
  for (const id of REQUIRED_COMPATIBILITY_TARGETS) assert.ok(getCompatibilityCategory(matrix, id));
});

test('planned compatibility targets cannot masquerade as measured support', async () => {
  const matrix = await loadMatrix();
  const target = getCompatibilityCategory(matrix, 'node-20');
  assert.notEqual(target.status, 'measured');
  assert.equal(isEvidenceBackedStatus(target.status), false);
});

test('EOL runtime measurements remain non-claimable', async () => {
  const matrix = await loadMatrix();
  const target = getCompatibilityCategory(matrix, 'node-20');
  assert.equal(target.status, 'measured-eol');
  assert.equal(isEvidenceBackedStatus(target.status), false);
});

test('validator rejects measured support without evidence', () => {
  const matrix = {
    schema: COMPATIBILITY_MATRIX_SCHEMA,
    policy: 'measured-envelope',
    categories: [{id:'bad-runtime', class:'runtime', status:'measured', evidence:null}]
  };
  assert.throws(() => validateCompatibilityMatrix(matrix, {requireTargets:false}), /lacks evidence/);
});

test('claimable compatibility categories require an evidence record and report provenance gaps separately', async () => {
  const matrix = await loadMatrix();
  const evidence = await loadEvidence();
  const result = validateCompatibilityEvidence(matrix, evidence, {expectedRepositoryFullName:'ahmedfayedesmail-ui/witness-engine'});
  assert.equal(result.valid, true);
  assert.ok(result.evidenceTargets >= 10);
  assert.equal(result.provenance.status, 'REVIEW_REQUIRED');
  assert.equal(result.provenance.claimableCategoryCount, 42);
  assert.equal(result.provenance.traceableCount, 39);
  assert.equal(result.provenance.untraceableCount, 3);
  const gapIds = result.provenance.gaps.map(item => item.id);
  for (const id of ['angular-runtime','vue-runtime','nest-runtime']) assert.ok(gapIds.includes(id));
  for (const id of ['react-runtime','nextjs-runtime','node-runtime','api-only-runtime','reverse-proxy-csp']) assert.ok(!gapIds.includes(id));
  assert.equal(result.provenance.evidenceVerification.level, 'STRUCTURAL_REFERENCE_CHECK');
  assert.equal(result.provenance.evidenceVerification.remoteResolution, 'NOT_PERFORMED');
  assert.equal(result.provenance.evidenceVerification.digestContentVerification, 'NOT_PERFORMED');
});

test('strict provenance mode rejects legacy evidence registrations until they are reconciled', async () => {
  const matrix = await loadMatrix();
  const evidence = await loadEvidence();
  assert.throws(
    () => validateCompatibilityEvidence(matrix, evidence, {requireTraceability:true}),
    /Compatibility evidence traceability is incomplete/
  );
});

test('validator rejects a measured category missing from durable evidence', async () => {
  const matrix = await loadMatrix();
  const evidence = {targets: []};
  assert.throws(() => validateCompatibilityEvidence(matrix, evidence), /lacks durable evidence record/);
});

test('non-web native platforms and human-only gates remain non-claimable', async () => {
  const matrix = await loadMatrix();
  for (const id of ['native-mobile-app','native-desktop-app','oauth-sso-mfa','captcha-human-step']) {
    const target = getCompatibilityCategory(matrix, id);
    assert.equal(isEvidenceBackedStatus(target.status), false);
  }
});

test('validator rejects universal-compatibility claims', () => {
  const matrix = {
    schema: COMPATIBILITY_MATRIX_SCHEMA,
    policy: 'measured-envelope',
    categories: [{id:'runtime', class:'runtime', status:'measured', evidence:'fixture'}],
    claim: 'universally compatible with every system'
  };
  assert.throws(() => validateCompatibilityMatrix(matrix, {requireTargets:false}), /Universal compatibility/);
});

test('strict provenance accepts a direct certificate bound to source, target, run and digest', () => {
  const matrix = smallMatrix([{id:'fixture-runtime', status:'measured', evidence:'synthetic-certificate-v1'}]);
  const evidence = {targets:[directRecord('fixture-runtime')]};
  const result = validateCompatibilityEvidence(matrix, evidence, {requireTraceability:true});
  assert.equal(result.provenance.status, 'COMPLETE');
  assert.equal(result.provenance.traceableCount, 1);
  assert.equal(result.provenance.gaps.length, 0);
});

test('strict provenance accepts a grouped certificate only when every child has direct proof', () => {
  const matrix = smallMatrix([{id:'framework-group', status:'measured', evidence:'framework-matrix-v1'}]);
  const evidence = {targets:[
    {
      id:'framework-group',
      status:'PASS',
      evidence:'framework-matrix-v1',
      cases:['framework-case-a','framework-case-b'],
      notes:['Aggregate claim is limited to the referenced exact-version cases.']
    },
    directRecord('framework-case-a', {evidence:'framework-case-v1', frameworkVersion:'18.3.1'}),
    directRecord('framework-case-b', {evidence:'framework-case-v1', frameworkVersion:'19.3.0', witnessCommit:'d'.repeat(40), runId:'case-b-run'})
  ]};
  const result = validateCompatibilityEvidence(matrix, evidence, {requireTraceability:true});
  assert.equal(result.provenance.status, 'COMPLETE');
  assert.equal(result.provenance.proofTypes['grouped-certificate'], 1);
});

test('strict provenance rejects a grouped certificate with a missing child case', () => {
  const matrix = smallMatrix([{id:'framework-group', status:'measured', evidence:'framework-matrix-v1'}]);
  const evidence = {targets:[{
    id:'framework-group',
    status:'PASS',
    evidence:'framework-matrix-v1',
    cases:['missing-version-case']
  }]};
  const audit = auditCompatibilityEvidence(matrix, evidence);
  assert.equal(audit.status, 'REVIEW_REQUIRED');
  assert.ok(audit.gaps[0].issues.some(issue => issue === 'missing-grouped-case:missing-version-case'));
  assert.throws(() => validateCompatibilityEvidence(matrix, evidence, {requireTraceability:true}), /missing-grouped-case/);
});

test('strict provenance accepts an evidence registration with an exact successful CI artifact locator', () => {
  const matrix = smallMatrix([{id:'static-html', status:'measured', evidence:'compatibility-lab'}]);
  const evidence = {targets:[{
    id:'static-html',
    status:'EVIDENCE-REGISTERED',
    evidence:'compatibility-lab',
    ciEvidence:[ciReference('static-html')]
  }]};
  const result = validateCompatibilityEvidence(matrix, evidence, {requireTraceability:true, expectedRepositoryFullName:'example/witness'});
  assert.equal(result.provenance.status, 'COMPLETE');
  assert.equal(result.provenance.proofTypes['ci-evidence'], 1);
});

test('CI evidence requires an explicit expected repository scope', () => {
  const matrix = smallMatrix([{id:'static-html', status:'measured', evidence:'compatibility-lab'}]);
  const evidence = {targets:[{
    id:'static-html',
    status:'EVIDENCE-REGISTERED',
    evidence:'compatibility-lab',
    ciEvidence:[ciReference('static-html')]
  }]};
  const audit = auditCompatibilityEvidence(matrix, evidence);
  assert.equal(audit.valid, false);
  assert.ok(audit.gaps[0].issues.includes('expected-ci-repository-not-supplied'));
});

test('strict provenance accepts a CI test selector only when its exact job and source revision are identified', () => {
  const matrix = smallMatrix([{id:'local-private-target', status:'measured-existing-ci', evidence:'authorization-tests'}]);
  const evidence = {targets:[{
    id:'local-private-target',
    status:'EVIDENCE-REGISTERED',
    evidence:'authorization-tests',
    ciEvidence:[{
      kind:'github-actions-job',
      repositoryFullName:'example/witness',
      runId:'12345',
      runUrl:'https://github.com/example/witness/actions/runs/12345',
      sourceCommit:'a'.repeat(40),
      jobId:'67890',
      jobName:'test-and-package',
      jobUrl:'https://github.com/example/witness/actions/runs/12345/job/67890',
      stepName:'Unit tests',
      testSelector:'tests/authorization.test.js',
      proofStatus:'success'
    }]
  }]};
  assert.equal(validateCompatibilityEvidence(matrix, evidence, {requireTraceability:true, expectedRepositoryFullName:'example/witness'}).provenance.status, 'COMPLETE');
});

test('CI evidence with an invalid artifact digest is not traceable', () => {
  const matrix = smallMatrix([{id:'static-html', status:'measured', evidence:'compatibility-lab'}]);
  const evidence = {targets:[{
    id:'static-html',
    status:'EVIDENCE-REGISTERED',
    evidence:'compatibility-lab',
    ciEvidence:[ciReference('static-html', {artifactSha256:'not-a-sha256'})]
  }]};
  const audit = auditCompatibilityEvidence(matrix, evidence, {expectedRepositoryFullName:'example/witness'});
  assert.equal(audit.valid, false);
  assert.ok(audit.gaps[0].issues.includes('missing-or-invalid-ci-artifact-digest'));
});

test('evidence reference mismatches are reported instead of silently accepted', () => {
  const matrix = smallMatrix([{id:'fixture-runtime', status:'measured', evidence:'expected-certificate-v1'}]);
  const evidence = {targets:[directRecord('fixture-runtime', {evidence:'different-certificate-v1'})]};
  const audit = auditCompatibilityEvidence(matrix, evidence);
  assert.ok(audit.gaps[0].issues.includes('evidence-reference-mismatch'));
  assert.throws(() => validateCompatibilityEvidence(matrix, evidence, {requireTraceability:true}), /evidence-reference-mismatch/);
});

test('boundary-only and unsupported categories do not require claimable proof records', () => {
  const matrix = smallMatrix([
    {id:'native-mobile-app', status:'unsupported-by-web-scanner', evidence:null},
    {id:'captcha-human-step', status:'boundary-only', evidence:'human-gate-boundary'}
  ]);
  const audit = auditCompatibilityEvidence(matrix, {targets:[]});
  assert.equal(audit.status, 'COMPLETE');
  assert.equal(audit.claimableCategoryCount, 0);
  assert.equal(audit.untraceableCount, 0);
});

test('duplicate evidence IDs are rejected to prevent ambiguous proof selection', () => {
  const matrix = smallMatrix([{id:'fixture-runtime', status:'measured', evidence:'synthetic-certificate-v1'}]);
  const record = directRecord('fixture-runtime');
  assert.throws(
    () => auditCompatibilityEvidence(matrix, {targets:[record, {...record}]}),
    /Duplicate compatibility evidence record/
  );
});

test('direct certificate with malformed source revision or digest remains untraceable', () => {
  const matrix = smallMatrix([{id:'fixture-runtime', status:'measured', evidence:'synthetic-certificate-v1'}]);
  const evidence = {targets:[directRecord('fixture-runtime', {witnessCommit:'short', evidenceSha256:'not-a-digest'})]};
  const audit = auditCompatibilityEvidence(matrix, evidence);
  assert.equal(audit.valid, false);
  assert.ok(audit.gaps[0].issues.includes('missing-or-invalid-source-revision'));
  assert.ok(audit.gaps[0].issues.includes('missing-or-invalid-evidence-digest'));
});


test('CI evidence rejects a foreign repository even when run, job and artifact IDs are well-formed', () => {
  const matrix = smallMatrix([{id:'static-html', status:'measured', evidence:'compatibility-lab'}]);
  const evidence = {targets:[{
    id:'static-html',
    status:'EVIDENCE-REGISTERED',
    evidence:'compatibility-lab',
    ciEvidence:[ciReference('static-html', {
      repositoryFullName:'other/project',
      runUrl:'https://github.com/other/project/actions/runs/12345',
      jobUrl:'https://github.com/other/project/actions/runs/12345/job/67890',
      artifactUrl:'https://github.com/other/project/actions/runs/12345/artifacts/99123'
    })]
  }]};
  const audit = auditCompatibilityEvidence(matrix, evidence, {expectedRepositoryFullName:'example/witness'});
  assert.equal(audit.valid, false);
  assert.ok(audit.gaps[0].issues.includes('ci-repository-mismatch'));
  assert.ok(audit.gaps[0].issues.includes('invalid-ci-run-url'));
  assert.ok(audit.gaps[0].issues.includes('invalid-ci-artifact-url'));
});

test('CI evidence URLs must exactly match the expected action route, not merely contain the run ID', () => {
  const matrix = smallMatrix([{id:'static-html', status:'measured', evidence:'compatibility-lab'}]);
  const evidence = {targets:[{
    id:'static-html',
    status:'EVIDENCE-REGISTERED',
    evidence:'compatibility-lab',
    ciEvidence:[ciReference('static-html', {
      runUrl:'https://github.com/example/witness/unexpected/actions/runs/12345'
    })]
  }]};
  const audit = auditCompatibilityEvidence(matrix, evidence, {expectedRepositoryFullName:'example/witness'});
  assert.equal(audit.valid, false);
  assert.ok(audit.gaps[0].issues.includes('invalid-ci-run-url'));
});
