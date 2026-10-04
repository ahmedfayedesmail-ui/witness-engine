import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildFirstRunOnboarding, ONBOARDING_SCHEMA } from '../src/onboarding.js';
import { issueRemoteAuthorization } from '../src/authorization.js';

const readyDoctor = {
  node: {ok: true},
  npm: {available: true},
  git: {available: true},
  workspaceWritable: true,
  selectedBrowserRuntime: 'playwright'
};

test('first-run onboarding identifies a ready environment but keeps authorization explicit', async () => {
  const result = await buildFirstRunOnboarding({
    url: 'https://staging.example',
    repoPath: '/workspace/app',
    doctorFn: async () => readyDoctor,
    resolveRepoFn: async () => 'https://github.com/example/app',
    probeFn: async () => ({ok: true, status: 200})
  });

  assert.equal(result.schema, ONBOARDING_SCHEMA);
  assert.equal(result.environment.node, true);
  assert.equal(result.environment.browser, true);
  assert.equal(result.repository, 'https://github.com/example/app');
  assert.equal(result.target.origin, 'https://staging.example');
  assert.equal(result.authorization.required, true);
  assert.equal(result.authorization.provided, false);
  assert.equal(result.readyForAuthorization, true);
  assert.equal(result.readyToScan, false);
  assert.match(result.authorization.command, /target challenge/);
  assert.match(result.authorization.followUp, /--output \.\/witness-grant\.json/);
});

test('first-run onboarding blocks when the browser is unavailable', async () => {
  const result = await buildFirstRunOnboarding({
    url: 'https://staging.example',
    doctorFn: async () => ({...readyDoctor, selectedBrowserRuntime: 'unavailable'}),
    resolveRepoFn: async () => 'https://github.com/example/app',
    probeFn: async () => ({ok: true})
  });

  assert.equal(result.readyToScan, false);
  assert.equal(result.steps.find(step => step.id === 'environment').status, 'blocked');
  assert.equal(result.readyForAuthorization, false);
  assert.equal(result.readyToScan, false);
});

test('first-run onboarding distinguishes unreachable target from authorization', async () => {
  const result = await buildFirstRunOnboarding({
    url: 'https://staging.example',
    doctorFn: async () => readyDoctor,
    resolveRepoFn: async () => 'https://github.com/example/app',
    probeFn: async () => ({ok: false, status: 503, reason: 'unreachable'})
  });

  assert.equal(result.readyToScan, false);
  assert.equal(result.steps.find(step => step.id === 'target').status, 'blocked');
  assert.equal(result.authorization.required, true);
  assert.equal(result.authorization.provided, false);
});

test('local onboarding emits the explicit local-repository grant command', async () => {
  const result = await buildFirstRunOnboarding({
    url: 'http://127.0.0.1:4173/',
    repoPath: '/workspace/app',
    local: true,
    grantPath: './local-grant.json',
    doctorFn: async () => readyDoctor,
    resolveRepoFn: async () => 'https://github.com/example/app',
    probeFn: async (url, options) => {
      assert.equal(options.allowPrivate, true);
      return {ok: true, status: 200};
    }
  });

  assert.equal(result.authorization.method, 'local-repository');
  assert.match(result.authorization.command, /authorize-local/);
  assert.match(result.authorization.command, /local-grant\.json/);
});

test('onboarding can be run without a target and asks for the missing target explicitly', async () => {
  const result = await buildFirstRunOnboarding({
    doctorFn: async () => readyDoctor,
    resolveRepoFn: async () => 'https://github.com/example/app'
  });

  assert.equal(result.target, null);
  assert.equal(result.steps.find(step => step.id === 'target').status, 'required');
  assert.equal(result.authorization.required, true);
});


test('valid authorization grant makes the onboarding assessment ready for scan', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-onboarding-grant-'));
  const grantFile = path.join(dir, 'grant.json');
  try {
    const grant = await issueRemoteAuthorization({
      url: 'https://staging.example',
      verification: {
        method: 'https-file',
        origin: 'https://staging.example',
        verifiedAt: '2026-10-04T12:00:00.000Z',
        tokenHash: 'a'.repeat(64),
        proof: {type: 'https-file', url: 'https://staging.example/.well-known/witness-verification.txt'}
      }
    });
    await fs.writeFile(grantFile, JSON.stringify(grant), {mode: 0o600});
    const result = await buildFirstRunOnboarding({
      url: 'https://staging.example',
      repoPath: '/workspace/app',
      grantFile,
      doctorFn: async () => readyDoctor,
      resolveRepoFn: async () => 'https://github.com/example/app',
      probeFn: async () => ({ok: true}),
    });
    assert.equal(result.authorization.provided, true);
    assert.equal(result.authorization.valid, true);
    assert.equal(result.readyForAuthorization, true);
    assert.equal(result.readyToScan, true);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});
