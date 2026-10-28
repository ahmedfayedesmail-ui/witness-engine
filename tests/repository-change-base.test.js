import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { assertSafeGitRevision, getChangedFiles } from '../src/repository.js';

// `--base` reaches `git diff` as a revision. A value git reads as an option, such as
// `--output=<path>`, must be refused loudly, not turned into a file write plus an empty diff.

const run = promisify(execFile);

async function fixtureRepo() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-change-base-'));
  const git = (...args) => run('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd: dir });
  await git('init', '-q');
  await fs.writeFile(path.join(dir, 'a.txt'), 'one\n');
  await git('add', 'a.txt');
  await git('commit', '-q', '-m', 'one');
  await fs.writeFile(path.join(dir, 'b.txt'), 'two\n');
  await git('add', 'b.txt');
  await git('commit', '-q', '-m', 'two');
  return dir;
}

test('option-shaped change bases are refused before git runs', async () => {
  const dir = await fixtureRepo();
  try {
    const target = path.join(dir, 'PWNED.txt');
    for (const base of ['--output=' + target, '-ooutput', '--output=' + target + ' HEAD~1', 'HEAD~1 --output=x', '']) {
      await assert.rejects(getChangedFiles(dir, base), /Invalid change base revision/, JSON.stringify(base));
    }
    const created = (await fs.readdir(dir)).filter(name => name.startsWith('PWNED'));
    assert.deepEqual(created, []);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('ordinary revisions still list changed files', async () => {
  const dir = await fixtureRepo();
  try {
    assert.deepEqual(await getChangedFiles(dir, 'HEAD~1'), ['b.txt']);
    assert.deepEqual(await getChangedFiles(dir), ['b.txt']);
    for (const ref of ['main', 'origin/feature-x', 'v1.2.3', 'HEAD^', 'a1b2c3d4e5f6']) {
      assert.equal(assertSafeGitRevision(ref), ref);
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
