import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyzeProcessEventLog } from '../src/process-mining.js';
import { checkProcessConformance } from '../src/process-conformance.js';
import {
  discoverProcessModel,
  ProcessModelDiscoveryError,
  PROCESS_MODEL_DISCOVERY_SCHEMA
} from '../src/process-model-discovery.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'witness.js');

function eventLog(cases, runId = 'run-1') {
  let offset = 0;
  const base = Date.parse('2026-10-28T10:00:00Z');
  return {
    schema: 'witness-process-event-log.v1',
    runId,
    events: cases.flatMap(([caseId, activities]) => activities.map((activity, index) => ({
      caseId,
      activity,
      timestamp: new Date(base + ((offset++) * 60_000)).toISOString(),
      eventId: `${caseId}-${index}`,
      sequence: index
    })))
  };
}

// Created branches to Approved or Rejected (merge at Closed); Approved loops
// back through Review; Rejected sometimes repeats itself; one case is rare.
const ORDER_CASES = [
  ['c1', ['Created', 'Approved', 'Closed']],
  ['c2', ['Created', 'Approved', 'Closed']],
  ['c3', ['Created', 'Rejected', 'Closed']],
  ['c4', ['Created', 'Rejected', 'Rejected', 'Closed']],
  ['c5', ['Created', 'Approved', 'Review', 'Approved', 'Closed']],
  ['c6', ['Created', 'Escalated']]
];

function orderAnalysis() {
  return analyzeProcessEventLog(eventLog(ORDER_CASES));
}

test('discovers branches, merges, self-loops, cycles and boundaries from observed transitions', () => {
  const report = discoverProcessModel(orderAnalysis());
  assert.equal(report.schema, PROCESS_MODEL_DISCOVERY_SCHEMA);
  assert.equal(report.status, 'DISCOVERED');
  assert.equal(report.comparable, true);

  assert.deepEqual(report.structure.branchPoints, [
    { activity: 'Approved', successors: ['Closed', 'Review'] },
    { activity: 'Created', successors: ['Approved', 'Escalated', 'Rejected'] }
  ]);
  assert.deepEqual(report.structure.mergePoints, [
    { activity: 'Approved', predecessors: ['Created', 'Review'] },
    { activity: 'Closed', predecessors: ['Approved', 'Rejected'] }
  ]);
  assert.deepEqual(report.structure.selfLoops, [{ activity: 'Rejected', frequency: 1, caseCount: 1 }]);
  assert.deepEqual(report.structure.cycles, [{ activities: ['Approved', 'Review'], transitionCount: 2 }]);
  assert.deepEqual(report.structure.unreachableFromStart, []);
  assert.deepEqual(report.structure.noPathToEnd, []);

  assert.deepEqual(report.model.startActivities, [{ activity: 'Created', caseCount: 6, caseShare: 1 }]);
  assert.deepEqual(report.model.endActivities.map((item) => item.activity), ['Closed', 'Escalated']);
  assert.equal(report.complexity.activityCount, 6);
  assert.equal(report.complexity.transitionCount, 8);
  assert.equal(report.coverage.rareTransitionCount, 0);
});

test('case filters move rare transitions out of the structure and list them explicitly', () => {
  const report = discoverProcessModel(orderAnalysis(), { minTransitionCases: 2 });
  const kept = report.model.transitions.map((item) => `${item.from}>${item.to}`);
  assert.deepEqual(kept, ['Approved>Closed', 'Created>Approved', 'Created>Rejected', 'Rejected>Closed']);
  assert.deepEqual(report.rareTransitions.map((item) => `${item.from}>${item.to}`),
    ['Approved>Review', 'Created>Escalated', 'Rejected>Rejected', 'Review>Approved']);
  assert.deepEqual(report.structure.cycles, []);
  assert.deepEqual(report.structure.selfLoops, []);
  // Escalated is a recorded end activity but its only incoming transition was
  // filtered, so the structure must say it is no longer reachable.
  assert.deepEqual(report.structure.unreachableFromStart, ['Escalated', 'Review']);
  assert.deepEqual(report.structure.noPathToEnd, ['Review']);
  assert.equal(report.coverage.rareTransitionCount, 4);
  assert.ok(report.coverage.retainedOccurrenceShare < 1);

  // Both transitions occur in c1, c2 and c5: 3 of 6 cases meets a 0.5 share.
  const share = discoverProcessModel(orderAnalysis(), { minTransitionShare: 0.5 });
  assert.deepEqual(share.model.transitions.map((item) => `${item.from}>${item.to}`), ['Approved>Closed', 'Created>Approved']);
  const stricter = discoverProcessModel(orderAnalysis(), { minTransitionShare: 0.51 });
  assert.deepEqual(stricter.model.transitions, []);
  assert.equal(stricter.referenceModelCandidate, null);
  assert.equal(stricter.referenceModelUnavailableReason, 'no_transitions_retained');
});

test('output is deterministic and independent of event input order', () => {
  const first = discoverProcessModel(orderAnalysis());
  const reversed = analyzeProcessEventLog({ ...eventLog(ORDER_CASES), events: [...eventLog(ORDER_CASES).events].reverse() });
  assert.deepEqual(discoverProcessModel(reversed).structure, first.structure);
  assert.deepEqual(discoverProcessModel(orderAnalysis()), first);
});

test('the candidate reference model is accepted by conformance and is marked unreviewed', () => {
  const log = eventLog(ORDER_CASES);
  const report = discoverProcessModel(analyzeProcessEventLog(log));
  const candidate = report.referenceModelCandidate;
  assert.equal(candidate.schema, 'witness-process-reference-model.v1');
  assert.equal(candidate.discovery.reviewStatus, 'UNREVIEWED_CANDIDATE');
  const conformance = checkProcessConformance(log, candidate);
  assert.equal(conformance.comparable, true);
  assert.equal(conformance.summary.deviatingCaseCount, 0, 'conformant by construction on its own log');
  assert.ok(report.limitations.some((line) => /conformant by construction/.test(line)));

  const filtered = discoverProcessModel(analyzeProcessEventLog(log), { minTransitionCases: 2 });
  const strict = checkProcessConformance(log, filtered.referenceModelCandidate);
  assert.ok(strict.summary.deviatingCaseCount > 0, 'filtered rare paths show up as deviations');
});

test('a non-comparable analysis yields a diagnostic, not a model', () => {
  const analysis = analyzeProcessEventLog({ schema: 'witness-process-event-log.v1', runId: 'bad', events: [{ caseId: 'c1', activity: 'Created', timestamp: null }] });
  const report = discoverProcessModel(analysis);
  assert.equal(report.status, 'NON_COMPARABLE');
  assert.equal(report.comparable, false);
  assert.equal(report.model, null);
  assert.equal(report.referenceModelCandidate, null);
  assert.deepEqual(report.reasons, ['analysis_not_comparable']);
});

test('malformed analyses and options fail closed with explicit codes', () => {
  const good = orderAnalysis();
  const expectCode = (fn, code) => assert.throws(fn, (error) => error instanceof ProcessModelDiscoveryError && error.code === code);
  expectCode(() => discoverProcessModel(null), 'MODEL_ANALYSIS_INVALID');
  expectCode(() => discoverProcessModel({ ...good, schema: 'other' }), 'MODEL_ANALYSIS_SCHEMA_INVALID');
  expectCode(() => discoverProcessModel({ ...good, processModel: undefined }), 'PROCESS_MODEL_MISSING');
  const unknown = structuredClone(good);
  unknown.processModel.transitions[0].to = 'Ghost';
  expectCode(() => discoverProcessModel(unknown), 'MODEL_TRANSITION_ACTIVITY_UNKNOWN');
  const counts = structuredClone(good);
  counts.processModel.transitions[0].caseCount = counts.processModel.transitions[0].frequency + 1;
  expectCode(() => discoverProcessModel(counts), 'MODEL_COUNT_INVALID');
  const duplicate = structuredClone(good);
  duplicate.processModel.activities.push({ ...duplicate.processModel.activities[0] });
  expectCode(() => discoverProcessModel(duplicate), 'MODEL_ACTIVITY_DUPLICATE');
  expectCode(() => discoverProcessModel(good, { minTransitionCases: 0 }), 'MODEL_FILTER_INVALID');
  expectCode(() => discoverProcessModel(good, { minTransitionShare: 1.5 }), 'MODEL_FILTER_INVALID');
  expectCode(() => discoverProcessModel(good, { maxTransitions: 3 }), 'MODEL_TRANSITION_LIMIT_EXCEEDED');
  expectCode(() => discoverProcessModel(good, { maxActivities: 2 }), 'MODEL_ACTIVITY_LIMIT_EXCEEDED');
});

test('a long linear trace is handled without recursion limits', () => {
  const activities = Array.from({ length: 900 }, (_, index) => `step-${String(index).padStart(4, '0')}`);
  const report = discoverProcessModel(analyzeProcessEventLog(eventLog([['c1', activities]])));
  assert.equal(report.complexity.transitionCount, 899);
  assert.deepEqual(report.structure.cycles, []);
  assert.deepEqual(report.structure.branchPoints, []);
});

async function tempDir(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'witness-discover-model-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
function cli(args) {
  const result = spawnSync(process.execPath, [BIN, 'process', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 15_000, env: { ...process.env } });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('real CLI: discover-model writes the report and candidate, refuses overwrites and bad options', async (t) => {
  const dir = await tempDir(t);
  const events = path.join(dir, 'events.json');
  await writeFile(events, JSON.stringify(eventLog(ORDER_CASES)), 'utf8');
  const analysis = path.join(dir, 'analysis.json');
  assert.equal(cli(['analyze', '--input', events, '--output', analysis]).code, 0);

  const output = path.join(dir, 'model.json');
  const candidate = path.join(dir, 'candidate.json');
  const run = cli(['discover-model', '--input', analysis, '--output', output, '--reference-model-output', candidate]);
  assert.equal(run.code, 0, run.stderr);
  const report = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(report.status, 'DISCOVERED');
  assert.equal(JSON.parse(await readFile(candidate, 'utf8')).discovery.reviewStatus, 'UNREVIEWED_CANDIDATE');

  const conformance = path.join(dir, 'conformance.json');
  assert.equal(cli(['conformance', '--input', events, '--model', candidate, '--output', conformance]).code, 0);

  const before = await readFile(output, 'utf8');
  assert.equal(cli(['discover-model', '--input', analysis, '--output', output]).code, 2);
  assert.equal(await readFile(output, 'utf8'), before, 'existing report is not replaced without --force');
  assert.equal(cli(['discover-model', '--input', analysis, '--output', path.join(dir, 'x.json'), '--reference-model-output', analysis]).code, 2);
  assert.equal(cli(['discover-model', '--input', analysis, '--output', path.join(dir, 'y.json'), '--min-transition-share', '2']).code, 2);
});

test('real CLI: discover-model on a non-comparable analysis exits 10 without a candidate', async (t) => {
  const dir = await tempDir(t);
  const events = path.join(dir, 'events.json');
  await writeFile(events, JSON.stringify({ schema: 'witness-process-event-log.v1', runId: 'bad', events: [{ caseId: 'c1', activity: 'Created', timestamp: null }] }), 'utf8');
  const analysis = path.join(dir, 'analysis.json');
  assert.equal(cli(['analyze', '--input', events, '--output', analysis]).code, 10);
  const candidate = path.join(dir, 'candidate.json');
  const run = cli(['discover-model', '--input', analysis, '--output', path.join(dir, 'model.json'), '--reference-model-output', candidate]);
  assert.equal(run.code, 10);
  assert.match(run.stdout, /analysis_not_comparable/);
  await assert.rejects(readFile(candidate, 'utf8'), { code: 'ENOENT' });
});
