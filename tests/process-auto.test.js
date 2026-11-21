import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runProcessCommand } from '../src/process-cli.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SAMPLE_CSV = path.join(REPO_ROOT, 'examples/sample-auto-mapping.csv');

async function fixtureDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'witness-process-auto-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function run(argv) {
  const stdout = [];
  const code = await runProcessCommand(argv, { stdout: (line) => stdout.push(line) });
  return { code, stdout: stdout.join('\n') };
}

function sampleRunId(report) {
  return report.runId;
}

test('one-command auto workflow produces a localized, evidence-linked report without leaking case-level rows', async (t) => {
  const dir = await fixtureDir(t);
  const output = path.join(dir, 'report.json');
  const summaryOutput = path.join(dir, 'report-summary.txt');
  const result = await run(['auto', '--input', SAMPLE_CSV, '--output', output, '--summary-output', summaryOutput, '--locale', 'ar', '--run-id', 'guided-001']);
  const reportText = await readFile(output, 'utf8');
  const summaryText = await readFile(summaryOutput, 'utf8');
  const report = JSON.parse(reportText);

  assert.equal(result.code, 9, 'small but comparable sample requires review');
  assert.match(result.stdout, /witness-process-automatic-analysis\.v1/);
  assert.equal(report.schema, 'witness-process-automatic-analysis.v1');
  assert.equal(report.status, 'REVIEW_REQUIRED');
  assert.equal(sampleRunId(report), 'guided-001');
  assert.equal(report.mapping.status, 'AUTO_MAP_HIGH_CONFIDENCE');
  assert.equal(report.mapping.autoMapEligible, true);
  assert.equal(report.source.sha256, report.mapping.source.sha256);
  assert.equal(report.eventLogSummary.eventCount, 15);
  assert.equal(report.analysis.comparable, true);
  assert.equal(report.readiness.status, 'REVIEW_REQUIRED');
  assert.equal(report.insights.locale, 'ar');
  assert.equal(report.decision.productionReady, false);
  assert.equal(report.decision.automatedOperationalPatternInsightsAllowed, false);
  assert.equal(Object.hasOwn(report, 'eventLog'), false, 'raw events are not embedded in the guided report');
  assert.doesNotMatch(reportText, /ORD-001/, 'case identifiers are not copied into the report');
  assert.match(summaryText, /ملخص ذكاء العمليات/);
  assert.match(summaryText, /مطلوب مراجعة بشرية/);
  assert.doesNotMatch(summaryText, /ORD-001/, 'case identifiers are not copied into the human-readable summary');
});

test('one-command auto workflow keeps Spanish explanations localized', async (t) => {
  const dir = await fixtureDir(t);
  const output = path.join(dir, 'report.json');
  const summaryOutput = path.join(dir, 'report-summary.txt');
  const result = await run(['auto', '--input', SAMPLE_CSV, '--output', output, '--summary-output', summaryOutput, '--locale', 'es']);
  const summaryText = await readFile(summaryOutput, 'utf8');
  assert.equal(result.code, 9);
  assert.match(summaryText, /Resumen de inteligencia de procesos/);
  assert.match(summaryText, /Se requiere revisión humana/);
  assert.match(summaryText, /Añada más casos completos/);
  assert.doesNotMatch(summaryText, /Collect additional complete cases/);
});

test('one-command auto workflow reaches exploratory readiness without implying production readiness', async (t) => {
  const dir = await fixtureDir(t);
  const input = path.join(dir, 'representative-synthetic.csv');
  const output = path.join(dir, 'report.json');
  const summaryOutput = path.join(dir, 'report-summary.txt');
  const activities = ['Order Created', 'Payment Approved', 'Item Packed', 'Order Shipped', 'Order Delivered'];
  const rows = [['Case ID', 'Activity', 'Event Timestamp', 'Event ID', 'Sequence']];
  let sequence = 0;
  for (let caseNumber = 1; caseNumber <= 40; caseNumber += 1) {
    const start = Date.UTC(2026, 8, 1, 8, 0, 0) + caseNumber * 3_600_000;
    for (let index = 0; index < activities.length; index += 1) {
      rows.push([
        `ORD-${String(caseNumber).padStart(3, '0')}`,
        activities[index],
        new Date(start + index * 60_000).toISOString(),
        `EVT-${String(sequence + 1).padStart(5, '0')}`,
        sequence
      ]);
      sequence += 1;
    }
  }
  await writeFile(input, `${rows.map((row) => row.join(',')).join('\n')}\n`, 'utf8');

  const result = await run(['auto', '--input', input, '--output', output, '--summary-output', summaryOutput, '--locale', 'en']);
  const reportText = await readFile(output, 'utf8');
  const summaryText = await readFile(summaryOutput, 'utf8');
  const report = JSON.parse(reportText);

  assert.equal(result.code, 0);
  assert.equal(report.status, 'READY_FOR_EXPLORATORY_ANALYSIS');
  assert.equal(report.eventLogSummary.eventCount, 200);
  assert.equal(report.eventLogSummary.caseCount, 40);
  assert.equal(report.eventLogSummary.activityCount, 5);
  assert.equal(report.analysis.comparable, true);
  assert.equal(report.decision.exploratoryAnalysisAllowed, true);
  assert.equal(report.decision.automatedOperationalPatternInsightsAllowed, false);
  assert.equal(report.decision.productionReady, false);
  assert.doesNotMatch(reportText, /ORD-001/);
  assert.match(summaryText, /Ready for exploratory analysis/);
  assert.match(summaryText, /40 cases/);
  assert.match(summaryText, /not a production certification/);
  assert.doesNotMatch(summaryText, /ORD-001/);
});

test('one-command auto workflow stops for human review when mapping evidence is weak', async (t) => {
  const dir = await fixtureDir(t);
  const input = path.join(dir, 'unclear.csv');
  const output = path.join(dir, 'report.json');
  const summaryOutput = path.join(dir, 'report-summary.txt');
  const rows = ['field_a,field_b,field_c,field_d', ...Array.from({ length: 14 }, (_, i) => `value-${i},other-${i},third-${i},fourth-${i}`)];
  await writeFile(input, `${rows.join('\n')}\n`, 'utf8');

  const result = await run(['auto', '--input', input, '--output', output, '--summary-output', summaryOutput, '--locale', 'en']);
  const report = JSON.parse(await readFile(output, 'utf8'));
  const summaryText = await readFile(summaryOutput, 'utf8');
  assert.equal(result.code, 9);
  assert.equal(report.status, 'REVIEW_REQUIRED');
  assert.equal(report.mapping.autoMapEligible, false);
  assert.equal(report.runId, null);
  assert.equal(report.analysis, null);
  assert.equal(report.readiness, null);
  assert.equal(report.insights, null);
  assert.equal(report.decision.automaticMappingUsed, false);
  assert.equal(report.decision.exploratoryAnalysisAllowed, false);
  assert.ok(Array.isArray(report.nextActions));
  assert.match(summaryText, /Human review required/);
  assert.match(summaryText, /No process analysis was run/);
});

test('one-command auto workflow blocks a bad timestamp that occurs beyond the mapping sample', async (t) => {
  const dir = await fixtureDir(t);
  const input = path.join(dir, 'late-invalid-time.csv');
  const output = path.join(dir, 'report.json');
  const source = await readFile(SAMPLE_CSV, 'utf8');
  const lines = source.trimEnd().split(/\r?\n/);
  const last = lines.length - 1;
  const lastColumns = lines[last].split(',');
  assert.match(lastColumns[2], /Z$/);
  lastColumns[2] = lastColumns[2].replace(/Z$/, '');
  lines[last] = lastColumns.join(',');
  await writeFile(input, `${lines.join('\n')}\n`, 'utf8');

  const result = await run(['auto', '--input', input, '--output', output, '--sample-size', '10', '--locale', 'en']);
  const report = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(report.mapping.autoMapEligible, true, 'the bounded sample alone still has a high-confidence mapping');
  assert.equal(result.code, 10);
  assert.equal(report.status, 'BLOCKED_NON_COMPARABLE');
  assert.equal(report.analysis.comparable, false);
  assert.ok(report.analysis.dataQuality.issueCodes.includes('TIMESTAMP_MISSING_OR_INVALID'));
  assert.equal(report.decision.exploratoryAnalysisAllowed, false);
  assert.equal(report.decision.automatedOperationalPatternInsightsAllowed, false);
  assert.equal(report.decision.productionReady, false);
});

test('one-command auto workflow refuses to overwrite source and rejects unsupported locales', async (t) => {
  const dir = await fixtureDir(t);
  const input = path.join(dir, 'source.csv');
  await writeFile(input, 'Case ID,Activity,Event Timestamp\nc1,A,2026-01-01T00:00:00Z\n', 'utf8');
  await assert.rejects(runProcessCommand(['auto', '--input', input, '--output', input], { stdout: () => {} }), /different from the CSV source/);
  await assert.rejects(runProcessCommand(['auto', '--input', input, '--output', path.join(dir, 'report.json'), '--summary-output', input], { stdout: () => {} }), /summary output must be different/);
  await assert.rejects(runProcessCommand(['auto', '--input', input, '--output', path.join(dir, 'report.json'), '--locale', 'fr'], { stdout: () => {} }), /locale must be one of/);
  const protectedJson = path.join(dir, 'not-written.json');
  const existingSummary = path.join(dir, 'existing-summary.txt');
  await writeFile(existingSummary, 'preserve this file\n', 'utf8');
  await assert.rejects(runProcessCommand(['auto', '--input', SAMPLE_CSV, '--output', protectedJson, '--summary-output', existingSummary], { stdout: () => {} }), /Output already exists/);
  assert.equal(await readFile(existingSummary, 'utf8'), 'preserve this file\n');
  await assert.rejects(readFile(protectedJson, 'utf8'), (error) => error.code === 'ENOENT');
  assert.equal((await readFile(input, 'utf8')).startsWith('Case ID'), true);
});
