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

test('doctor falls back to npm.cmd when npm is exposed through the Windows command shim', async () => {
  const calls = [];
  const fakeExec = async (command) => {
    calls.push(command);
    if (command === 'npm') {
      const error = new Error('spawn npm ENOENT');
      error.code = 'ENOENT';
      throw error;
    }
    return {stdout: command === 'npm.cmd' ? '11.6.2\n' : 'git version 2.55.0\n', stderr: ''};
  };
  const result = await doctor({workspacePath: process.cwd(), execFileFn: fakeExec});
  assert.equal(result.npm.available, true);
  assert.equal(result.npm.command, 'npm.cmd');
  assert.deepEqual(calls.filter(command => command.startsWith('npm')), ['npm', 'npm.cmd']);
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
