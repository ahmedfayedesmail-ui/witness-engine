import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'witness.js');
const EXAMPLES = path.join(ROOT, 'examples');

async function tempDir(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'witness-readiness-cli-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
async function readJson(file) { return JSON.parse(await readFile(file, 'utf8')); }
async function writeJson(file, value) { await writeFile(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8'); return file; }
function cli(args) {
  const result = spawnSync(process.execPath, [BIN, 'process', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 15_000, maxBuffer: 8 * 1024 * 1024, env: { ...process.env } });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('real CLI emits exploratory readiness and does not claim production readiness', async (t) => {
  const dir = await tempDir(t);
  const input = path.join(EXAMPLES, 'event-log.json');
  const model = path.join(EXAMPLES, 'reference-model-orders.json');
  const output = path.join(dir, 'readiness.json');
  const result = cli(['readiness', '--input', input, '--model', model, '--output', output, '--min-events', '1', '--min-cases', '1', '--min-activities', '2', '--min-boundary-coverage', '0.95', '--locale', 'ar']);
  assert.equal(result.code, 0, result.stderr);
  const report = await readJson(output);
  assert.equal(report.status, 'READY_FOR_EXPLORATORY_ANALYSIS');
  assert.equal(report.decision.productionReady, false);
  assert.equal(report.decision.endToEndCycleTimeClaimAllowed, false);
  assert.equal(report.lifecycleScope.boundaryCoverage, 1);
  assert.match(result.stdout, /READY_FOR_EXPLORATORY_ANALYSIS/);
});

test('real CLI writes REVIEW_REQUIRED for an undersized event log with exit code 9', async (t) => {
  const dir = await tempDir(t);
  const output = path.join(dir, 'readiness.json');
  const result = cli(['readiness', '--input', path.join(EXAMPLES, 'event-log.json'), '--output', output]);
  assert.equal(result.code, 9, result.stderr);
  const report = await readJson(output);
  assert.equal(report.status, 'REVIEW_REQUIRED');
  assert.equal(report.analysisComparable, true);
});

test('real CLI blocks a non-comparable event log with exit code 10', async (t) => {
  const dir = await tempDir(t);
  const inputData = await readJson(path.join(EXAMPLES, 'event-log.json'));
  inputData.events[0].timestamp = null;
  const input = await writeJson(path.join(dir, 'broken-events.json'), inputData);
  const output = path.join(dir, 'readiness.json');
  const result = cli(['readiness', '--input', input, '--output', output]);
  assert.equal(result.code, 10, result.stderr);
  const report = await readJson(output);
  assert.equal(report.status, 'BLOCKED_NON_COMPARABLE');
  assert.equal(report.decision.exploratoryAnalysisAllowed, false);
});

test('real CLI refuses output that would replace the event log or reference model', async (t) => {
  const dir = await tempDir(t);
  const input = path.join(EXAMPLES, 'event-log.json');
  const model = path.join(EXAMPLES, 'reference-model-orders.json');
  const inputBefore = await readFile(input, 'utf8');
  const result = cli(['readiness', '--input', input, '--model', model, '--output', input]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /different from the event log and reference model/);
  assert.equal(await readFile(input, 'utf8'), inputBefore);
});

test('real CLI refuses pre-existing output unless force is explicitly supplied', async (t) => {
  const dir = await tempDir(t);
  const output = path.join(dir, 'readiness.json');
  await writeFile(output, 'keep-me\n', 'utf8');
  const result = cli(['readiness', '--input', path.join(EXAMPLES, 'event-log.json'), '--output', output]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /Output already exists/);
  assert.equal(await readFile(output, 'utf8'), 'keep-me\n');
});

test('real CLI rejects unknown readiness options', async () => {
  const result = cli(['readiness', '--input', path.join(EXAMPLES, 'event-log.json'), '--output', '/tmp/readiness.json', '--trust-me']);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /Unknown option --trust-me/);
});
