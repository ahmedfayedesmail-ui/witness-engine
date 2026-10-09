import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createLocalAuthorization, writeAuthorization } from '../src/authorization.js';
import { verifyApplicationCard } from '../src/proof-engagement.js';
import { verifyProofEngagement } from '../src/proof-engagement.js';
import { verifyProofFriction } from '../src/proof-friction.js';
import { verifyCriticalWorkflowsArtifact } from '../src/proof-intake.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'witness.js');

async function makeRepo(dir) {
  await fs.mkdir(dir, {recursive:true});
  await execFileAsync('git', ['init', '-q'], {cwd:dir});
}

test('proof init CLI creates deterministic intake and all four artifacts verify', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-proof-init-cli-'));
  try {
    const repo = path.join(dir, 'repo');
    await makeRepo(repo);
    const grant = path.join(dir, 'grant.json');
    await writeAuthorization(grant, await createLocalAuthorization({url:'http://127.0.0.1:4173/', repo, ttlHours:1}));
    const base = [
      CLI,'proof','init',
      '--name','Example Commerce',
      '--domain','ecommerce',
      '--target-url','http://127.0.0.1:4173/',
      '--environment','local',
      '--grant',grant,
      '--authorized-by','owner@example.test',
      '--authorization-reference','AUTH-INTAKE-CLI-001',
      '--workflow-name','Guest opens catalog',
      '--workflow-persona','guest',
      '--workflow-route','/',
      '--workflow-action','Categories',
      '--workflow-destination','/#shop'
    ];
    const out1=path.join(dir,'out1'); const out2=path.join(dir,'out2');
    const r1=JSON.parse((await execFileAsync(process.execPath,[...base,'--output-dir',out1],{cwd:ROOT})).stdout);
    const r2=JSON.parse((await execFileAsync(process.execPath,[...base,'--output-dir',out2],{cwd:ROOT})).stdout);
    assert.equal(r1.applicationCard.fingerprint,r2.applicationCard.fingerprint);
    assert.equal(r1.proofEngagement.fingerprint,r2.proofEngagement.fingerprint);
    assert.equal(r1.criticalWorkflows.fingerprint,r2.criticalWorkflows.fingerprint);
    assert.equal(r1.proofFriction.fingerprint,r2.proofFriction.fingerprint);
    const card=JSON.parse(await fs.readFile(r1.applicationCard.path,'utf8'));
    const engagement=JSON.parse(await fs.readFile(r1.proofEngagement.path,'utf8'));
    const workflows=JSON.parse(await fs.readFile(r1.criticalWorkflows.path,'utf8'));
    const friction=JSON.parse(await fs.readFile(r1.proofFriction.path,'utf8'));
    assert.equal(verifyApplicationCard(card),true);
    assert.equal(verifyProofEngagement(engagement),true);
    assert.equal(verifyCriticalWorkflowsArtifact(workflows),true);
    assert.equal(verifyProofFriction(friction),true);
    assert.equal(friction.effortStatus,'NOT_MEASURED');
    assert.equal(friction.commercialReadiness,'NOT_MEASURED');
    assert.equal(card.framework,'NOT_MEASURED');
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('proof init CLI rejects missing authorization and missing critical workflow', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-proof-init-cli-errors-'));
  try {
    const common=[CLI,'proof','init','--name','Example','--domain','saas','--target-url','https://example.test','--environment','staging','--authorized-by','owner@example.test','--authorization-reference','AUTH-MISSING','--workflow-name','Open home','--workflow-persona','guest','--workflow-route','/','--output-dir',path.join(dir,'out')];
    await assert.rejects(execFileAsync(process.execPath,common,{cwd:ROOT}),error=>error.code===2);
    const repo=path.join(dir,'repo'); await makeRepo(repo);
    const grant=path.join(dir,'grant.json'); await writeAuthorization(grant,await createLocalAuthorization({url:'http://127.0.0.1:4173/',repo,ttlHours:1}));
    const missingWorkflow=[CLI,'proof','init','--name','Example','--domain','saas','--target-url','http://127.0.0.1:4173/','--environment','local','--grant',grant,'--authorized-by','owner@example.test','--authorization-reference','AUTH-MISSING-WORKFLOW','--workflow-persona','guest','--workflow-route','/','--output-dir',path.join(dir,'out2')];
    await assert.rejects(execFileAsync(process.execPath,missingWorkflow,{cwd:ROOT}),error=>error.code===2);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('proof init artifacts fail verification after tampering', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-proof-init-cli-tamper-'));
  try {
    const repo=path.join(dir,'repo'); await makeRepo(repo);
    const grant=path.join(dir,'grant.json'); await writeAuthorization(grant,await createLocalAuthorization({url:'http://127.0.0.1:4173/',repo,ttlHours:1}));
    const output=path.join(dir,'out');
    await execFileAsync(process.execPath,[CLI,'proof','init','--name','Example','--domain','ecommerce','--target-url','http://127.0.0.1:4173/','--environment','local','--grant',grant,'--authorized-by','owner@example.test','--authorization-reference','AUTH-TAMPER','--workflow-name','Open catalog','--workflow-persona','guest','--workflow-route','/','--output-dir',output],{cwd:ROOT});
    const files=[
      ['witness-application-card.v1.json',verifyApplicationCard,'name'],
      ['witness-proof-engagement.v1.json',verifyProofEngagement,'objective'],
      ['witness-critical-workflows.v1.json',verifyCriticalWorkflowsArtifact,'version'],
      ['witness-proof-friction.v1.json',verifyProofFriction,'notes']
    ];
    for (const [name,verify,key] of files) {
      const target=path.join(output,name);
      const artifact=JSON.parse(await fs.readFile(target,'utf8'));
      if (key==='version') artifact.version=99; else artifact[key]=key==='name'?'Tampered':(key==='objective'?'Tampered': 'Tampered');
      assert.equal(verify(artifact),false,name);
    }
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('proof init CLI accepts a deterministic multi-step critical workflow JSON file', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-proof-init-cli-multi-'));
  try {
    const repo=path.join(dir,'repo'); await makeRepo(repo);
    const grant=path.join(dir,'grant.json');
    await writeAuthorization(grant,await createLocalAuthorization({url:'http://127.0.0.1:4173/',repo,ttlHours:1}));
    const stepsFile=path.join(dir,'workflow-steps.json');
    await fs.writeFile(stepsFile,JSON.stringify([
      {label:'Dismiss cookie message',persona:'guest',route:'/#/',action:{text:'Me want it!',match:'contains',kind:'safe-candidate'},expectedDestination:'/#/'},
      {label:'Open About Us',persona:'guest',route:'/#/',action:{text:'About Us',match:'contains',kind:'link-navigation'},expectedDestination:'/#/about'}
    ],null,2));
    const output=path.join(dir,'out');
    const args=[
      CLI,'proof','init','--name','Example Commerce','--domain','ecommerce','--target-url','http://127.0.0.1:4173/','--environment','local',
      '--grant',grant,'--authorized-by','owner@example.test','--authorization-reference','AUTH-MULTI-CLI-001',
      '--workflow-name','Guest dismisses cookie message and opens About Us','--workflow-persona','guest','--workflow-route','/#/',
      '--workflow-steps',stepsFile,'--output-dir',output
    ];
    await execFileAsync(process.execPath,args,{cwd:ROOT});
    const card=JSON.parse(await fs.readFile(path.join(output,'witness-application-card.v1.json'),'utf8'));
    const engagement=JSON.parse(await fs.readFile(path.join(output,'witness-proof-engagement.v1.json'),'utf8'));
    const workflows=JSON.parse(await fs.readFile(path.join(output,'witness-critical-workflows.v1.json'),'utf8'));
    assert.equal(verifyCriticalWorkflowsArtifact(workflows),true);
    assert.equal(workflows.workflows[0].steps.length,2);
    assert.equal(workflows.workflows[0].steps[0].label,'Dismiss cookie message');
    assert.equal(workflows.workflows[0].steps[1].expectedDestination,'/#/about');
    assert.equal(card.criticalWorkflows[0].id,workflows.workflows[0].id);
    assert.equal(engagement.criticalWorkflowId,workflows.workflows[0].id);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});
