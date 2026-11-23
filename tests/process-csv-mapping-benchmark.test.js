import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAutoMappingBenchmarkCorpus } from '../benchmarks/auto-mapping-corpus.js';
import { evaluateProcessCsvMappingBenchmark, PROCESS_CSV_MAPPING_BENCHMARK_SCHEMA } from '../src/process-csv-mapping-benchmark.js';

test('synthetic auto-mapping benchmark has zero false automatic acceptances', () => {
  const report = evaluateProcessCsvMappingBenchmark(buildAutoMappingBenchmarkCorpus());
  assert.equal(report.schema, PROCESS_CSV_MAPPING_BENCHMARK_SCHEMA);
  assert.equal(report.fixtureCount, 24);
  assert.equal(report.metrics.falseAutomaticAcceptanceCount, 0);
  assert.equal(report.metrics.incorrectAcceptedMappingCount, 0);
  assert.equal(report.metrics.unsafeFixtureReviewRate, 1);
  assert.equal(report.gatePassed, true);
});

test('benchmark demonstrates all clearly-labelled positive fixtures and exact mappings', () => {
  const report = evaluateProcessCsvMappingBenchmark(buildAutoMappingBenchmarkCorpus());
  const positives = report.results.filter((item) => item.expectedAutoMap);
  assert.equal(positives.length, 6);
  assert.ok(positives.every((item) => item.actualAutoMap), JSON.stringify(positives.filter((item) => !item.actualAutoMap)));
  assert.ok(positives.every((item) => item.mappingExact === true), JSON.stringify(positives.filter((item) => item.mappingExact !== true)));
});

test('benchmark report contains only fixture metadata, mappings, blockers and aggregate metrics', () => {
  const fixtures = buildAutoMappingBenchmarkCorpus();
  const report = evaluateProcessCsvMappingBenchmark(fixtures);
  const encoded = JSON.stringify(report);
  assert.equal(encoded.includes('2026-04-01T10:00:00Z'), false);
  assert.equal(encoded.includes('EVT-1'), false);
  assert.ok(report.limitations.some((value) => value.includes('synthetic')));
  assert.equal(fixtures.length, report.fixtureCount);
});

test('benchmark CLI writes a new report and refuses to clobber an existing report by default', async (t) => {
  const { mkdtemp, readFile, rm, writeFile } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const script = path.join(root, 'scripts', 'evaluate-auto-mapping-benchmark.mjs');
  const directory = await mkdtemp(path.join(os.tmpdir(), 'witness-mapping-benchmark-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const firstReport = path.join(directory, 'benchmark.json');
  const firstRun = spawnSync(process.execPath, [script, '--output', firstReport], { cwd: root, encoding: 'utf8', timeout: 15_000 });
  assert.equal(firstRun.status, 0, firstRun.stderr);
  assert.equal(JSON.parse(await readFile(firstReport, 'utf8')).gatePassed, true);

  const sentinel = path.join(directory, 'sentinel.json');
  await writeFile(sentinel, '{"sentinel":"preserve"}\n', 'utf8');
  const blocked = spawnSync(process.execPath, [script, '--output', sentinel], { cwd: root, encoding: 'utf8', timeout: 15_000 });
  assert.equal(blocked.status, 1, blocked.stderr);
  assert.match(blocked.stderr, /Output already exists/);
  assert.equal(await readFile(sentinel, 'utf8'), '{"sentinel":"preserve"}\n');
});
