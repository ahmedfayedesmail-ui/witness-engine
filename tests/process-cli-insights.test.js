import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'witness.js');

async function tempDir(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'witness-process-insights-cli-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function cli(args) {
  const result = spawnSync(process.execPath, [BIN, 'process', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20_000,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env }
  });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

async function writeJson(file, data) {
  await writeFile(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  return file;
}

async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

function makeLog({ cases = 20, invalidTime = false } = {}) {
  const events = [];
  const base = Date.parse('2026-02-01T00:00:00Z');
  for (let index = 0; index < cases; index += 1) {
    const id = `safe-case-${index + 1}`;
    const activities = index % 4 === 0
      ? ['Created', 'Paid', 'Paid', 'Completed']
      : ['Created', 'Paid', 'Completed'];
    for (let step = 0; step < activities.length; step += 1) {
      const timestamp = new Date(base + index * 86_400_000 + step * 60_000).toISOString();
      events.push({ caseId: id, activity: activities[step], timestamp: invalidTime && index === 0 && step === 1 ? 'not-a-time' : timestamp, eventId: `${id}-event-${step}`, sequence: step });
    }
  }
  return { schema: 'witness-process-event-log.v1', runId: 'cli-insights-fixture', events };
}

function referenceModel() {
  return {
    schema: 'witness-process-reference-model.v1', modelId: 'simple-orders',
    activities: ['Created', 'Paid', 'Completed'],
    transitions: [{ from: 'Created', to: 'Paid' }, { from: 'Paid', to: 'Completed' }],
    startActivities: ['Created'], endActivities: ['Completed']
  };
}

test('real CLI help documents the non-expert insights entry point and supported locales', () => {
  const result = cli(['--help']);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /witness process insights --analysis/);
  assert.match(result.stdout, /--locale en\|es\|ar/);
  assert.match(result.stdout, /incomplete analysis suppresses operational conclusions/i);
});

test('real CLI writes localized plain-language insight report', async (t) => {
  const dir = await tempDir(t);
  const eventFile = await writeJson(path.join(dir, 'events.json'), makeLog());
  const analysisFile = path.join(dir, 'analysis.json');
  assert.equal(cli(['analyze', '--input', eventFile, '--output', analysisFile]).code, 0);
  const outputFile = path.join(dir, 'insights-ar.json');
  const result = cli(['insights', '--analysis', analysisFile, '--output', outputFile, '--locale', 'ar']);
  assert.equal(result.code, 0, result.stderr);
  const report = await readJson(outputFile);
  assert.equal(report.schema, 'witness-process-insights.v1');
  assert.equal(report.locale, 'ar');
  assert.match(report.executiveSummary, /الحالات \d+/);
  assert.ok(report.insights.length > 0);
  assert.ok(JSON.parse(result.stdout).insightCount > 0);
});

test('real CLI combines analysis and conformance in one actionable report', async (t) => {
  const dir = await tempDir(t);
  const eventFile = await writeJson(path.join(dir, 'events.json'), makeLog());
  const analysisFile = path.join(dir, 'analysis.json');
  const conformanceFile = path.join(dir, 'conformance.json');
  const modelFile = await writeJson(path.join(dir, 'model.json'), referenceModel());
  const insightFile = path.join(dir, 'insights.json');
  assert.equal(cli(['analyze', '--input', eventFile, '--output', analysisFile]).code, 0);
  assert.equal(cli(['conformance', '--input', eventFile, '--model', modelFile, '--output', conformanceFile]).code, 9);
  const result = cli(['insights', '--analysis', analysisFile, '--conformance', conformanceFile, '--output', insightFile, '--locale', 'en']);
  assert.equal(result.code, 0, result.stderr);
  const report = await readJson(insightFile);
  assert.ok(report.sources.conformance);
  assert.ok(report.insights.some((item) => item.type === 'PROCESS_CONFORMANCE_DEVIATIONS'));
  assert.ok(report.insights.find((item) => item.type === 'PROCESS_CONFORMANCE_DEVIATIONS').evidence.some((ref) => ref.source === 'conformance'));
});

test('real CLI writes a non-comparable diagnostic report and returns code 10 for incomplete analysis', async (t) => {
  const dir = await tempDir(t);
  const eventFile = await writeJson(path.join(dir, 'events.json'), makeLog({ cases: 4, invalidTime: true }));
  const analysisFile = path.join(dir, 'analysis.json');
  const analysisResult = cli(['analyze', '--input', eventFile, '--output', analysisFile]);
  assert.equal(analysisResult.code, 10);
  const reportFile = path.join(dir, 'insights.json');
  const result = cli(['insights', '--analysis', analysisFile, '--output', reportFile, '--locale', 'es']);
  assert.equal(result.code, 10, result.stderr);
  const report = await readJson(reportFile);
  assert.equal(report.status, 'NON_COMPARABLE');
  assert.deepEqual(report.insights.map((item) => item.type), ['DATA_QUALITY_BLOCKER']);
});

test('real CLI refuses to overwrite an input report, even with --force', async (t) => {
  const dir = await tempDir(t);
  const eventFile = await writeJson(path.join(dir, 'events.json'), makeLog());
  const analysisFile = path.join(dir, 'analysis.json');
  assert.equal(cli(['analyze', '--input', eventFile, '--output', analysisFile]).code, 0);
  const original = await readFile(analysisFile, 'utf8');
  const result = cli(['insights', '--analysis', analysisFile, '--output', analysisFile, '--force']);
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /must be different from all input reports/i);
  assert.equal(await readFile(analysisFile, 'utf8'), original);
});

test('real CLI validates locale, minimum sample threshold and unknown arguments', async (t) => {
  const dir = await tempDir(t);
  const eventFile = await writeJson(path.join(dir, 'events.json'), makeLog());
  const analysisFile = path.join(dir, 'analysis.json');
  assert.equal(cli(['analyze', '--input', eventFile, '--output', analysisFile]).code, 0);
  let result = cli(['insights', '--analysis', analysisFile, '--output', path.join(dir, 'bad-locale.json'), '--locale', 'fr']);
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /locale must be one of: en, es, ar/i);
  result = cli(['insights', '--analysis', analysisFile, '--output', path.join(dir, 'bad-threshold.json'), '--minimum-cases', '0']);
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /minimum-cases must be an integer/i);
  result = cli(['insights', '--analysis', analysisFile, '--output', path.join(dir, 'bad-option.json'), '--surprise', 'true']);
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /Unknown option/i);
});

test('real CLI report is deterministic across repeated runs for identical inputs', async (t) => {
  const dir = await tempDir(t);
  const eventFile = await writeJson(path.join(dir, 'events.json'), makeLog());
  const analysisFile = path.join(dir, 'analysis.json');
  assert.equal(cli(['analyze', '--input', eventFile, '--output', analysisFile]).code, 0);
  const aPath = path.join(dir, 'insights-a.json');
  const bPath = path.join(dir, 'insights-b.json');
  assert.equal(cli(['insights', '--analysis', analysisFile, '--output', aPath]).code, 0);
  assert.equal(cli(['insights', '--analysis', analysisFile, '--output', bPath]).code, 0);
  assert.deepEqual(await readJson(aPath), await readJson(bPath));
});
