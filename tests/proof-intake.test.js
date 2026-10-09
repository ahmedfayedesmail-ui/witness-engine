import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { buildApplicationCard, buildProofEngagement, verifyApplicationCard, verifyProofEngagement } from '../src/proof-engagement.js';
import { verifyProofFriction } from '../src/proof-friction.js';
import { buildCriticalWorkflowsArtifact, verifyCriticalWorkflowsArtifact, buildProofIntake } from '../src/proof-intake.js';
import { writeAuthorization } from '../src/authorization.js';

const execFileAsync = promisify(execFile);

async function makeRepo(dir) {
  await fs.mkdir(dir, {recursive:true});
  await execFileAsync('git', ['init', '-q'], {cwd:dir});
}

test('proof intake builds deterministic four-artifact engagement', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-proof-intake-'));
  const repo = path.join(dir, 'repo');
  await makeRepo(repo);
  const grant = path.join(dir, 'grant.json');
  const out1 = path.join(dir, 'out1');
  const out2 = path.join(dir, 'out2');
  try {
    const { createLocalAuthorization } = await import('../src/authorization.js');
    await writeAuthorization(grant, await createLocalAuthorization({url:'http://127.0.0.1:4173/', repo, ttlHours:1}));
    const input = {
      name:'Example Commerce', domain:'ecommerce', targetUrl:'http://127.0.0.1:4173/', environment:'local',
      authorizationFile:grant, authorizedBy:'owner@example.test', authorizationReference:'AUTH-INTAKE-001',
      workflowName:'Guest opens catalog', workflowPersona:'guest', workflowRoute:'/', workflowAction:'Categories', workflowDestination:'/#shop'
    };
    const first = await buildProofIntake({...input, outputDir:out1});
    const second = await buildProofIntake({...input, outputDir:out2});
    assert.equal(first.applicationCard.fingerprint, second.applicationCard.fingerprint);
    assert.equal(first.proofEngagement.fingerprint, second.proofEngagement.fingerprint);
    assert.equal(first.criticalWorkflows.fingerprint, second.criticalWorkflows.fingerprint);
    assert.equal(first.proofFriction.fingerprint, second.proofFriction.fingerprint);
    const card = JSON.parse(await fs.readFile(first.applicationCard.path, 'utf8'));
    const engagement = JSON.parse(await fs.readFile(first.proofEngagement.path, 'utf8'));
    const workflows = JSON.parse(await fs.readFile(first.criticalWorkflows.path, 'utf8'));
    const friction = JSON.parse(await fs.readFile(first.proofFriction.path, 'utf8'));
    assert.equal(verifyApplicationCard(card), true);
    assert.equal(verifyProofEngagement(engagement), true);
    assert.equal(verifyCriticalWorkflowsArtifact(workflows), true);
    assert.equal(verifyProofFriction(friction), true);
    assert.equal(card.framework, 'NOT_MEASURED');
    assert.equal(card.frontendArchitecture, 'NOT_MEASURED');
    assert.equal(card.backendArchitecture, 'NOT_MEASURED');
    assert.equal(engagement.outcome.status, 'PENDING');
    assert.equal(friction.effortStatus, 'NOT_MEASURED');
  } finally { await fs.rm(dir, {recursive:true, force:true}); }
});

test('proof intake rejects an invalid or missing authorization grant', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-proof-intake-auth-'));
  try {
    await assert.rejects(() => buildProofIntake({
      name:'No Auth', domain:'saas', targetUrl:'https://example.test', environment:'staging',
      authorizationFile:path.join(dir,'missing.json'), authorizedBy:'owner@example.test', authorizationReference:'AUTH-MISSING',
      workflowName:'Open home', workflowPersona:'guest', workflowRoute:'/'
    }), /ENOENT/);
  } finally { await fs.rm(dir, {recursive:true, force:true}); }
});

test('critical workflow intake rejects missing workflow identity', () => {
  assert.throws(() => buildCriticalWorkflowsArtifact({workflowName:'',workflowPersona:'guest',workflowRoute:'/'}), /workflowName is required/);
  assert.throws(() => buildCriticalWorkflowsArtifact({workflowName:'Open home',workflowPersona:'',workflowRoute:'/'}), /workflowPersona is required/);
});

test('critical workflow fingerprint rejects tampering', () => {
  const artifact = buildCriticalWorkflowsArtifact({workflowName:'Open home',workflowPersona:'guest',workflowRoute:'/',workflowAction:'Home',workflowDestination:'/'});
  const tampered = {...artifact, workflows:artifact.workflows.map(workflow => ({...workflow,label:'Tampered'}))};
  assert.equal(verifyCriticalWorkflowsArtifact(tampered), false);
  assert.match(artifact.fingerprint, /^[a-f0-9]{64}$/);
});

test('multi-step critical workflow intake is deterministic, verified, and linked to the engagement', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-proof-intake-multi-'));
  const repo = path.join(dir, 'repo');
  await makeRepo(repo);
  const grant = path.join(dir, 'grant.json');
  try {
    const { createLocalAuthorization } = await import('../src/authorization.js');
    await writeAuthorization(grant, await createLocalAuthorization({url:'http://127.0.0.1:4173/', repo, ttlHours:1}));
    const workflowSteps = [
      {label:'Dismiss cookie message',persona:'guest',route:'/#/',action:{text:'Me want it!',match:'contains',kind:'safe-candidate'},expectedDestination:'/#/'},
      {label:'Open About Us',persona:'guest',route:'/#/',action:{text:'About Us',match:'contains',kind:'link-navigation'},expectedDestination:'/#/about'}
    ];
    const input = {
      name:'Example Commerce',domain:'ecommerce',targetUrl:'http://127.0.0.1:4173/',environment:'local',
      authorizationFile:grant,authorizedBy:'owner@example.test',authorizationReference:'AUTH-MULTI-001',
      workflowName:'Guest dismisses cookie message and opens About Us',workflowPersona:'guest',workflowRoute:'/#/',
      workflowSteps
    };
    const first=await buildProofIntake({...input,outputDir:path.join(dir,'first')});
    const second=await buildProofIntake({...input,outputDir:path.join(dir,'second')});
    assert.equal(first.criticalWorkflows.fingerprint,second.criticalWorkflows.fingerprint);
    const card=JSON.parse(await fs.readFile(first.applicationCard.path,'utf8'));
    const engagement=JSON.parse(await fs.readFile(first.proofEngagement.path,'utf8'));
    const workflow=JSON.parse(await fs.readFile(first.criticalWorkflows.path,'utf8'));
    assert.equal(verifyCriticalWorkflowsArtifact(workflow),true);
    assert.equal(workflow.workflows.length,1);
    assert.equal(workflow.workflows[0].steps.length,2);
    assert.equal(workflow.workflows[0].steps[0].action.text,'Me want it!');
    assert.equal(workflow.workflows[0].steps[1].action.text,'About Us');
    assert.equal(card.criticalWorkflows[0].id,workflow.workflows[0].id);
    assert.equal(engagement.criticalWorkflowId,workflow.workflows[0].id);
    assert.equal(verifyApplicationCard(card),true);
    assert.equal(verifyProofEngagement(engagement),true);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('multi-step critical workflow intake fails closed on invalid step files', () => {
  assert.throws(() => buildCriticalWorkflowsArtifact({
    workflowName:'Invalid workflow',workflowPersona:'guest',workflowRoute:'/',
    workflowSteps:[]
  }), /1 to 12 steps/);
  assert.throws(() => buildCriticalWorkflowsArtifact({
    workflowName:'Invalid workflow',workflowPersona:'guest',workflowRoute:'/',
    workflowSteps:[{label:'Missing route',action:'About Us'}]
  }), /workflowSteps\[0\]\.route is required/);
});
