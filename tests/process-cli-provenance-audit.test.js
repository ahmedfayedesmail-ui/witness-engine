import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildProcessEventLogFromRun } from '../src/process-log-from-run.js';

async function writeJson(file, value) { await writeFile(file, JSON.stringify(value, null, 2) + '\n'); return file; }
async function fixtureDir(t) { const dir = await mkdtemp(path.join(os.tmpdir(), 'witness-provenance-cli-')); t.after(() => rm(dir, { recursive: true, force: true })); return dir; }
function sourceRun() { return { schema: 'witness-scan.v5', runId: 'cli-audit-001', pages: [{ persona: 'customer', transitions: [
  { persona: 'customer', status: 'observed', observedAt: '2026-06-01T10:00:00.000Z', observedSequence: 0, action: { kind: 'link-navigation' } },
  { persona: 'customer', status: 'observed', observedAt: '2026-06-01T10:00:01.000Z', observedSequence: 1, action: { kind: 'button' } }
]}] }; }
async function runCli(args) {
  const runner = fileURLToPath(new URL('../bin/witness.js', import.meta.url));
  return spawnSync(process.execPath, [runner, 'process', ...args], { encoding: 'utf8', timeout: 10000 });
}

test('CLI audit-run-log accepts a consistent event log and emits a bounded report', async (t) => {
  const dir = await fixtureDir(t);
  const runFile = await writeJson(path.join(dir, 'run.json'), sourceRun());
  const logFile = await writeJson(path.join(dir, 'log.json'), buildProcessEventLogFromRun(sourceRun()));
  const output = path.join(dir, 'audit.json');
  const result = await runCli(['audit-run-log', '--input', runFile, '--event-log', logFile, '--output', output]);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(report.integrityStatus, 'CONSISTENT');
  assert.equal(report.eligibleForBaseline, true);
  assert.match(result.stdout, /businessProcessConformanceEligible/);
});

test('CLI audit-run-log uses exit 11 on tampered data and refuses source overwrite', async (t) => {
  const dir = await fixtureDir(t);
  const runFile = await writeJson(path.join(dir, 'run.json'), sourceRun());
  const tampered = buildProcessEventLogFromRun(sourceRun());
  tampered.events[0].timestamp = '2026-06-01T11:00:00Z';
  const logFile = await writeJson(path.join(dir, 'log.json'), tampered);
  const output = path.join(dir, 'audit.json');
  const result = await runCli(['audit-run-log', '--input', runFile, '--event-log', logFile, '--output', output]);
  assert.equal(result.status, 11);
  assert.equal(JSON.parse(await readFile(output, 'utf8')).integrityStatus, 'MISMATCH');
  const collide = await runCli(['audit-run-log', '--input', runFile, '--event-log', logFile, '--output', runFile, '--force']);
  assert.equal(collide.status, 2);
  assert.match(collide.stderr, /Refusing to overwrite an input file/);
});

test('CLI audit-run-log uses exit 10 for faithful but incomplete observations', async (t) => {
  const dir = await fixtureDir(t);
  const run = { schema: 'witness-scan.v5', runId: 'incomplete', pages: [{ persona: 'guest', transitions: [{ persona: 'guest', status: 'observed', action: { kind: 'button' } }] }] };
  const runFile = await writeJson(path.join(dir, 'run.json'), run);
  const logFile = await writeJson(path.join(dir, 'log.json'), buildProcessEventLogFromRun(run));
  const output = path.join(dir, 'audit.json');
  const result = await runCli(['audit-run-log', '--input', runFile, '--event-log', logFile, '--output', output]);
  assert.equal(result.status, 10);
  const report = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(report.integrityStatus, 'CONSISTENT');
  assert.equal(report.eligibleForBaseline, false);
});
