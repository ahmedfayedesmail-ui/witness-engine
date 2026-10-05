import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {doctor} from '../src/doctor.js';
import {buildFirstRunOnboarding} from '../src/onboarding.js';

test('doctor checks write access in the requested workspace, not a hard-coded POSIX path', async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-doctor-workspace-'));
  try {
    const result = await doctor({workspacePath: workspace});
    assert.equal(result.workspaceWritable, true);
    assert.equal(result.workspacePath, path.resolve(workspace));
  } finally {
    await fs.rm(workspace, {recursive:true, force:true});
  }
});

test('doctor resolves the npm.cmd Windows shim without relying on shell=true', async () => {
  const calls = [];
  const fakeExec = async (command, args = [], options = {}) => {
    calls.push({command, args, options});
    if (command === 'npm') {
      const error = new Error('spawn npm ENOENT');
      error.code = 'ENOENT';
      throw error;
    }
    if (process.platform === 'win32' && String(command).toLowerCase().endsWith('cmd.exe')) {
      assert.equal(options.windowsVerbatimArguments, true);
      return {stdout: '11.19.0\n', stderr: ''};
    }
    if (command === 'npm.cmd') {
      return {stdout: '11.19.0\n', stderr: ''};
    }
    return {stdout: 'git version 2.55.0\n', stderr: ''};
  };
  const result = await doctor({workspacePath: process.cwd(), execFileFn: fakeExec});
  assert.equal(result.npm.available, true);
  assert.equal(result.npm.command, 'npm.cmd');
  const npmCalls = calls.filter(call =>
    call.command === 'npm' ||
    call.command === 'npm.cmd' ||
    String(call.command).toLowerCase().endsWith('cmd.exe')
  );
  assert.equal(npmCalls[0].command, 'npm');
  assert.ok(npmCalls.some(call =>
    call.command === 'npm.cmd' ||
    String(call.command).toLowerCase().endsWith('cmd.exe')
  ));
});

test('onboarding passes the repository path to doctor as the workspace under test', async () => {
  const expectedWorkspace = 'C:\\Temp\\customer-repo';
  let receivedWorkspace = null;
  const result = await buildFirstRunOnboarding({
    url: 'http://127.0.0.1:4173/',
    repoPath: expectedWorkspace,
    local: true,
    doctorFn: async (options = {}) => {
      receivedWorkspace = options.workspacePath;
      return {
        node:{ok:true},
        npm:{available:true},
        git:{available:true},
        workspaceWritable:true,
        selectedBrowserRuntime:'playwright'
      };
    },
    resolveRepoFn: async () => 'https://github.com/example/customer-repo',
    probeFn: async () => ({ok:true,status:200})
  });
  assert.equal(receivedWorkspace, expectedWorkspace);
  assert.equal(result.environment.workspace, true);
  assert.equal(result.readyToScan, false);
  assert.equal(result.authorization.provided, false);
});

test('doctor exposes machine-readable setup friction signals without classifying root cause', async () => {
  const result = await doctor({
    workspacePath: path.join(os.tmpdir(), 'witness-doctor-friction'),
    execFileFn: async () => {
      const error = new Error('command unavailable');
      error.code = 'ENOENT';
      throw error;
    }
  });
  assert.ok(Array.isArray(result.setup.frictionSignals));
  assert.ok(result.setup.frictionSignals.some(signal => signal.code === 'DOCTOR_GIT_UNAVAILABLE'));
  assert.ok(result.setup.frictionSignals.some(signal => signal.code === 'DOCTOR_NPM_UNAVAILABLE'));
  assert.ok(result.setup.setupStatus === 'ATTENTION_REQUIRED');
});
