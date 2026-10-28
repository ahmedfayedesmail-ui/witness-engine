import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyzeProcessEventLog } from '../src/process-mining.js';
import { buildProcessInsights } from '../src/process-insights.js';
import { assessProcessReadiness } from '../src/process-readiness.js';
import { discoverProcessModel } from '../src/process-model-discovery.js';
import { compareProcessVariantDrift } from '../src/process-variant-drift.js';
import { renderProcessReportHtml, formatDuration, ProcessReportError, MAX_REPORT_VARIANTS } from '../src/process-report.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'witness.js');
const GENERATED_AT = '2026-10-28T12:00:00.000Z';

function eventLog(cases, runId = 'run-1') {
  let offset = 0;
  const base = Date.parse('2026-10-28T10:00:00Z');
  return {
    schema: 'witness-process-event-log.v1',
    runId,
    events: cases.flatMap(([caseId, activities]) => activities.map((activity, index) => ({
      caseId, activity, timestamp: new Date(base + ((offset++) * 60_000)).toISOString(), eventId: `${caseId}-${index}`, sequence: index
    })))
  };
}

const CASES = [
  ['c1', ['Create', 'Approve', 'Close']],
  ['c2', ['Create', 'Approve', 'Close']],
  ['c3', ['Create', 'Reject', 'Close']]
];

function fullInputs() {
  const log = eventLog(CASES);
  const analysis = analyzeProcessEventLog(log);
  return {
    log,
    analysis,
    readiness: assessProcessReadiness(log),
    insights: buildProcessInsights({ analysis }),
    model: discoverProcessModel(analysis)
  };
}

test('a complete report has every contract section, its metadata and no script', () => {
  const { analysis, readiness, insights, model } = fullInputs();
  const { html, summary } = renderProcessReportHtml({ analysis, readiness, insights, model, generatedAt: GENERATED_AT });
  for (const heading of ['At a glance', 'Data quality and readiness', 'Findings', 'Observed paths', 'Process structure', 'Timing', 'Change against an earlier run', 'What this report does not establish', 'Technical appendix']) {
    assert.ok(html.includes(`>${heading}</h2>`), `missing section ${heading}`);
  }
  assert.ok(html.includes('Run <code>run-1</code>'));
  assert.ok(html.includes(`Report generated ${GENERATED_AT}`));
  assert.match(html, /WITNESS \d+\.\d+\.\d+/);
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.equal(summary.comparable, true);
  assert.deepEqual(summary.inputs, ['analysis', 'readiness', 'findings', 'process model']);
});

test('a small sample is shown as REVIEW REQUIRED, never as a clean pass', () => {
  const { analysis, readiness, insights } = fullInputs();
  const { html, summary } = renderProcessReportHtml({ analysis, readiness, insights, generatedAt: GENERATED_AT });
  assert.equal(readiness.status, 'REVIEW_REQUIRED');
  assert.equal(summary.status, 'REVIEW REQUIRED');
  assert.ok(html.includes('class="badge warn">REVIEW REQUIRED'));
  assert.ok(html.includes('Production readiness: <strong>not established</strong>'));
});

test('without a readiness assessment the verdict is NOT ASSESSED', () => {
  const { analysis } = fullInputs();
  assert.equal(renderProcessReportHtml({ analysis, generatedAt: GENERATED_AT }).summary.status, 'NOT ASSESSED');
});

test('an incomplete analysis yields an INCOMPLETE report with its issues and no findings section claims', () => {
  const analysis = analyzeProcessEventLog({ schema: 'witness-process-event-log.v1', runId: 'bad', events: [{ caseId: 'c1', activity: 'Create', timestamp: null }] });
  const { html, summary } = renderProcessReportHtml({ analysis, generatedAt: GENERATED_AT });
  assert.equal(summary.status, 'INCOMPLETE');
  assert.equal(summary.comparable, false);
  assert.ok(html.includes('class="badge bad">INCOMPLETE'));
  assert.ok(html.includes('TIMESTAMP_MISSING_OR_INVALID'));
});

test('hostile labels, ids and messages are escaped everywhere', () => {
  const payload = '<img src=x onerror=alert(1)>"\'&';
  const log = eventLog([['<script>c1</script>', [payload, 'Close']], ['c2', [payload, 'Close']]], '<b>run</b>');
  const analysis = analyzeProcessEventLog(log);
  const model = discoverProcessModel(analysis);
  const { html } = renderProcessReportHtml({ analysis, insights: buildProcessInsights({ analysis }), model, generatedAt: GENERATED_AT });
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /<b>run<\/b>/);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;'));
});

test('insights or a model built from another analysis are refused', () => {
  const { analysis, insights, model } = fullInputs();
  const other = analyzeProcessEventLog(eventLog([['x1', ['A', 'B']]], 'run-2'));
  const expectCode = (fn, code) => assert.throws(fn, (error) => error instanceof ProcessReportError && error.code === code);
  expectCode(() => renderProcessReportHtml({ analysis: other, insights, generatedAt: GENERATED_AT }), 'REPORT_INPUT_MISMATCH');
  expectCode(() => renderProcessReportHtml({ analysis: other, model, generatedAt: GENERATED_AT }), 'REPORT_INPUT_MISMATCH');
  expectCode(() => renderProcessReportHtml({ analysis, drift: { schema: 'other' }, generatedAt: GENERATED_AT }), 'REPORT_INPUT_SCHEMA_INVALID');
  expectCode(() => renderProcessReportHtml({ analysis: { schema: 'nope' }, generatedAt: GENERATED_AT }), 'REPORT_ANALYSIS_INVALID');
  expectCode(() => renderProcessReportHtml({ analysis, generatedAt: '2026-10-28T12:00:00' }), 'REPORT_GENERATED_AT_INVALID');
});

test('a non-comparable comparison is reported as such with no change counts', () => {
  const { analysis } = fullInputs();
  const drift = compareProcessVariantDrift({ ...analysis, activityLabelPolicy: 'p1' }, { ...analysis, activityLabelPolicy: 'p2' });
  const { html } = renderProcessReportHtml({ analysis, drift, generatedAt: GENERATED_AT });
  assert.ok(html.includes('The runs are not comparable (activity_label_policy_mismatch)'));
  assert.ok(!html.includes('Paths no longer seen'));
});

test('a comparable comparison lists path changes in plain words', () => {
  const before = analyzeProcessEventLog(eventLog([['c1', ['Create', 'Approve', 'Close']]], 'run-0'));
  const { analysis } = fullInputs();
  const drift = compareProcessVariantDrift(before, analysis);
  const { html } = renderProcessReportHtml({ analysis, drift, generatedAt: GENERATED_AT });
  assert.ok(html.includes('New path'));
  assert.ok(html.includes('Paths no longer seen'));
});

test('long path lists are capped and say so; output is deterministic', () => {
  const cases = Array.from({ length: MAX_REPORT_VARIANTS + 5 }, (_, i) => [`c${i}`, ['Start', `Step-${i}`, 'End']]);
  const analysis = analyzeProcessEventLog(eventLog(cases));
  const first = renderProcessReportHtml({ analysis, generatedAt: GENERATED_AT });
  assert.equal(first.summary.variantsTruncated, true);
  assert.ok(first.html.includes(`Showing the ${MAX_REPORT_VARIANTS} most frequent of ${MAX_REPORT_VARIANTS + 5} paths`));
  assert.equal(renderProcessReportHtml({ analysis, generatedAt: GENERATED_AT }).html, first.html);
});

test('durations are formatted for people, and missing values are a dash', () => {
  assert.equal(formatDuration(450), '450 ms');
  assert.equal(formatDuration(42_000), '42.0 s');
  assert.equal(formatDuration(5 * 60_000 + 7_000), '5 min 7 s');
  assert.equal(formatDuration(2 * 3_600_000 + 15 * 60_000), '2 h 15 min');
  assert.equal(formatDuration(3 * 86_400_000), '3 d 0 h');
  assert.equal(formatDuration(null), '—');
});

test('Arabic findings are marked right-to-left', () => {
  const { analysis } = fullInputs();
  const { html } = renderProcessReportHtml({ analysis, insights: buildProcessInsights({ analysis, locale: 'ar' }), generatedAt: GENERATED_AT });
  assert.ok(html.includes('<div lang="ar" dir="rtl">'));
});

async function tempDir(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'witness-process-report-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
function cli(args) {
  const result = spawnSync(process.execPath, [BIN, 'process', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 15_000, env: { ...process.env } });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('real CLI: report writes HTML from analyze/insights/discover-model output and refuses overwrites', async (t) => {
  const dir = await tempDir(t);
  const events = path.join(dir, 'events.json');
  await writeFile(events, JSON.stringify(eventLog(CASES)), 'utf8');
  const analysis = path.join(dir, 'analysis.json');
  const insights = path.join(dir, 'insights.json');
  const model = path.join(dir, 'model.json');
  assert.equal(cli(['analyze', '--input', events, '--output', analysis]).code, 0);
  assert.equal(cli(['insights', '--analysis', analysis, '--output', insights]).code, 0);
  assert.equal(cli(['discover-model', '--input', analysis, '--output', model]).code, 0);
  const output = path.join(dir, 'report.html');
  const run = cli(['report', '--analysis', analysis, '--insights', insights, '--model', model, '--output', output]);
  assert.equal(run.code, 0, run.stderr);
  const html = await readFile(output, 'utf8');
  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(html.includes('Process structure'));

  assert.equal(cli(['report', '--analysis', analysis, '--output', output]).code, 2, 'existing report is not replaced');
  assert.equal(cli(['report', '--analysis', analysis, '--output', analysis]).code, 2, 'input is never overwritten');
  const otherEvents = path.join(dir, 'other.json');
  await writeFile(otherEvents, JSON.stringify(eventLog([['x', ['A', 'B']]], 'run-2')), 'utf8');
  const otherAnalysis = path.join(dir, 'other-analysis.json');
  assert.equal(cli(['analyze', '--input', otherEvents, '--output', otherAnalysis]).code, 0);
  const mismatch = cli(['report', '--analysis', otherAnalysis, '--insights', insights, '--output', path.join(dir, 'mismatch.html')]);
  assert.equal(mismatch.code, 2);
  assert.match(mismatch.stderr, /different analysis/);
});

test('real CLI: report on an incomplete analysis exits 10 and still writes the diagnostic report', async (t) => {
  const dir = await tempDir(t);
  const events = path.join(dir, 'events.json');
  await writeFile(events, JSON.stringify({ schema: 'witness-process-event-log.v1', runId: 'bad', events: [{ caseId: 'c1', activity: 'A', timestamp: null }] }), 'utf8');
  const analysis = path.join(dir, 'analysis.json');
  assert.equal(cli(['analyze', '--input', events, '--output', analysis]).code, 10);
  const output = path.join(dir, 'report.html');
  assert.equal(cli(['report', '--analysis', analysis, '--output', output]).code, 10);
  assert.ok((await readFile(output, 'utf8')).includes('INCOMPLETE'));
});
