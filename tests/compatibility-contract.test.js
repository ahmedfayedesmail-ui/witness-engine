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
  validateCompatibilityEvidence,
  validateCompatibilityInputs
} from '../src/compatibility-contract.js';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

async function loadMatrix() {
  return JSON.parse(await fs.readFile(path.join(ROOT, 'docs', 'compatibility-matrix.v1.json'), 'utf8'));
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

test('claimable compatibility categories require a durable evidence record', async () => {
  const matrix = await loadMatrix();
  const evidence = JSON.parse(await fs.readFile(path.join(ROOT, 'docs', 'compatibility-evidence', 'frameworks-v1.json'), 'utf8'));
  const result = validateCompatibilityEvidence(matrix, evidence);
  assert.equal(result.valid, true);
  assert.ok(result.evidenceTargets >= 10);
});

test('compatibility execution inputs validate matrix and evidence together',async()=>{
  const matrix=await loadMatrix();
  const evidence=JSON.parse(await fs.readFile(path.join(ROOT,'docs','compatibility-evidence','frameworks-v1.json'),'utf8'));
  const result=validateCompatibilityInputs(matrix,evidence);
  assert.equal(result.matrix.valid,true);
  assert.equal(result.evidence.valid,true);
  assert.ok(result.matrix.claimableCount>0);
  assert.ok(result.evidence.evidenceTargets>=result.matrix.claimableCount);
});

test('validator rejects a measured category missing from durable evidence', async () => {
  const matrix = await loadMatrix();
  const evidence = {targets: []};
  assert.throws(() => validateCompatibilityEvidence(matrix, evidence), /lacks durable evidence record/);
});

test('validator rejects evidence documents with an unknown schema',()=>{
  const matrix={schema:COMPATIBILITY_MATRIX_SCHEMA,policy:'measured-envelope',categories:[
    {id:'runtime',class:'runtime',status:'measured',evidence:'runtime-cert-v1'}
  ]};
  const evidence={schema:'unrecognized-compatibility-evidence.v9',targets:[
    {id:'runtime',status:'PASS',evidence:'runtime-cert-v1'}
  ]};
  assert.throws(()=>validateCompatibilityEvidence(matrix,evidence),/Unsupported compatibility evidence schema/);
});

test('validator rejects unknown evidence statuses for a claimable category', () => {
  const matrix={schema:COMPATIBILITY_MATRIX_SCHEMA,policy:'measured-envelope',categories:[
    {id:'runtime',class:'runtime',status:'measured',evidence:'runtime-cert-v1'}
  ]};
  const evidence={targets:[{id:'runtime',status:'BROKEN',evidence:'runtime-cert-v1'}]};
  assert.throws(()=>validateCompatibilityEvidence(matrix,evidence),/not successful/);
});

test('validator rejects a durable record linked to a different evidence source', () => {
  const matrix={schema:COMPATIBILITY_MATRIX_SCHEMA,policy:'measured-envelope',categories:[
    {id:'runtime',class:'runtime',status:'measured',evidence:'runtime-cert-v1'}
  ]};
  const evidence={targets:[{id:'runtime',status:'PASS',evidence:'other-cert-v1'}]};
  assert.throws(()=>validateCompatibilityEvidence(matrix,evidence),/evidence reference mismatch/);
});

test('validator rejects duplicate evidence records instead of selecting one silently', () => {
  const matrix={schema:COMPATIBILITY_MATRIX_SCHEMA,policy:'measured-envelope',categories:[
    {id:'runtime',class:'runtime',status:'measured',evidence:'runtime-cert-v1'}
  ]};
  const evidence={targets:[
    {id:'runtime',status:'FAIL',evidence:'runtime-cert-v1'},
    {id:'runtime',status:'PASS',evidence:'runtime-cert-v1'}
  ]};
  assert.throws(()=>validateCompatibilityEvidence(matrix,evidence),/duplicate evidence record/);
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
