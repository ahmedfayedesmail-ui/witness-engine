import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

import {buildCriticalWorkflowsArtifact, verifyCriticalWorkflowsArtifact} from '../src/proof-intake.js';

const execFileAsync = promisify(execFile);
const root = process.cwd();

test('Juice Shop proof requires an explicit immutable WITNESS source and retains target isolation', async () => {
  const workflowPath = path.join(root, '.github', 'workflows', 'real-world-corpus-juice-shop-proof.yml');
  const workflow = await fs.readFile(workflowPath, 'utf8');

  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /witness_ref:[\s\S]*?required: true[\s\S]*?type: string/);
  assert.ok(workflow.includes('WITNESS_REF: ${{ inputs.witness_ref }}'));
  assert.ok(workflow.includes('test "$actual" = "$WITNESS_REF"'));
  assert.ok(workflow.includes('configure-juice-shop-critical-workflow.mjs'));
  assert.ok(workflow.includes('docker network create --driver bridge --internal'));
  assert.ok(workflow.includes('Build disposable WITNESS proof executor'));
  assert.ok(workflow.includes('Tear down isolated proof environment'));
  assert.ok(workflow.includes('actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803'));
  assert.ok(workflow.includes('actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02'));
  assert.equal(workflow.includes('TARGET_REF'), false);
  assert.equal(workflow.includes('TARGET_PR'), false);
  assert.equal(workflow.includes('4363cda31ff7cf63d20724d102f8909a3e769c5c'), false);

  await assert.rejects(
    fs.access(path.join(root, '.github', 'workflows', 'real-world-corpus-juice-shop.yml')),
    {code: 'ENOENT'}
  );
});

test('Juice Shop critical workflow expands to a fingerprint-verified three-step read-only journey', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-juice-workflow-'));
  const artifactPath = path.join(tempDir, 'witness-critical-workflows.v1.json');
  const scriptPath = path.join(root, 'scripts', 'configure-juice-shop-critical-workflow.mjs');

  try {
    const intake = buildCriticalWorkflowsArtifact({
      workflowName: 'Open home',
      workflowPersona: 'guest',
      workflowRoute: '/#/'
    });
    await fs.writeFile(artifactPath, JSON.stringify(intake, null, 2) + String.fromCharCode(10));

    await execFileAsync(process.execPath, [scriptPath, artifactPath], {cwd: root, timeout: 10000});
    const result = JSON.parse(await fs.readFile(artifactPath, 'utf8'));

    assert.equal(verifyCriticalWorkflowsArtifact(result), true);
    assert.equal(result.schema, 'witness-critical-workflows.v1');
    assert.equal(result.workflows.length, 1);
    assert.deepEqual(result.workflows[0].steps.map(step => step.id), [
      'storefront',
      'open-apple-juice',
      'observe-apple-juice'
    ]);
    assert.equal(result.workflows[0].steps[1].action.text, 'Apple Juice');
    assert.equal(result.workflows[0].steps[1].expectedDestination, '/#/product/1');
    assert.equal(result.workflows[0].steps[2].route, '/#/product/1');
    assert.equal(result.workflows[0].steps.every(step => step.persona === 'guest'), true);
  } finally {
    await fs.rm(tempDir, {recursive: true, force: true});
  }
});

test('Juice Shop proof health gate bounds the real Docker build path and fails closed', async () => {
  const workflowPath = path.join(root, '.github', 'workflows', 'real-world-corpus-juice-shop-proof.yml');
  const workflow = await fs.readFile(workflowPath, 'utf8');
  const start = workflow.indexOf('      - name: Verify Docker engine and build storage health');
  const end = workflow.indexOf('      - name: Build disposable WITNESS proof executor', start);
  assert.ok(start >= 0 && end > start, 'Docker health-check step must precede image build.');
  const health = workflow.slice(start, end);
  assert.ok(health.includes('timeout --signal=TERM --kill-after=3s "${limit_seconds}s" "$@"'));
  assert.ok(health.includes('run_bounded "Docker client/server version" 20 docker version'));
  assert.ok(health.includes('run_bounded "Docker container-list API" 20 docker ps -a --format'));
  assert.ok(health.includes('run_bounded "Docker BuildKit smoke build" 60 docker build --no-cache --progress=plain'));
  assert.ok(health.includes('witness-buildkit-healthcheck:${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}'));
  assert.ok(health.includes('trap cleanup_build_probe EXIT'), 'The disposable probe image/context must be cleaned on every exit.');
  assert.ok(health.includes('docker image rm -f "$probe_image"'));
  assert.ok(health.includes('rm -rf "$probe_dir"'));
  assert.ok(health.includes('failed or timed out after'));
  assert.ok(health.includes('exit "$status"'), 'A failed/timed-out probe must fail the job.');
});
