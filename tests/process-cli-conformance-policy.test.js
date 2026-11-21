import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

async function fixtureDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'witness-conformance-policy-cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
async function writeJson(file, value) { await writeFile(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8'); return file; }
const runner = fileURLToPath(new URL('../bin/witness.js', import.meta.url));
const eventLog = {
  schema: 'witness-process-event-log.v1', runId: 'policy-cli', events: [
    { caseId: 'exception', activity: 'Create', timestamp: '2026-01-01T10:00:00Z', eventId: 'e1', sequence: 1 },
    { caseId: 'exception', activity: 'Approve', timestamp: '2026-01-01T10:01:00Z', eventId: 'e2', sequence: 2 },
    { caseId: 'exception', activity: 'Cancel', timestamp: '2026-01-01T10:02:00Z', eventId: 'e3', sequence: 3 },
    { caseId: 'clean', activity: 'Create', timestamp: '2026-01-01T11:00:00Z', eventId: 'e4', sequence: 4 },
    { caseId: 'clean', activity: 'Approve', timestamp: '2026-01-01T11:01:00Z', eventId: 'e5', sequence: 5 },
    { caseId: 'clean', activity: 'Ship', timestamp: '2026-01-01T11:02:00Z', eventId: 'e6', sequence: 6 }
  ]
};
const model = {
  schema: 'witness-process-reference-model.v1', modelId: 'policy-cli-model',
  activities: ['Create', 'Approve', 'Ship', 'Cancel'],
  transitions: [{ from: 'Create', to: 'Approve' }, { from: 'Approve', to: 'Ship' }, { from: 'Create', to: 'Cancel' }],
  startActivities: ['Create'], endActivities: ['Ship', 'Cancel']
};
const allowlist = {
  schema: 'witness-process-conformance-allowlist.v1',
  rules: [{ ruleId: 'approved-cancel', code: 'TRANSITION_NOT_ALLOWED', from: 'Approve', to: 'Cancel', reason: 'Approved exception CASE-123.', approvedBy: 'process-owner', approvalReference: 'CASE-123', expiresAt: '2099-01-01T00:00:00Z' }]
};

test('actual CLI reports allowlisted violations without deleting raw deviation and returns policy exit 0', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'events.json'), eventLog);
  const modelFile = await writeJson(path.join(dir, 'model.json'), model);
  const allowlistFile = await writeJson(path.join(dir, 'allowlist.json'), allowlist);
  const output = path.join(dir, 'report.json');
  const child = spawnSync(process.execPath, [runner, 'process', 'conformance', '--input', input, '--model', modelFile, '--allowlist', allowlistFile, '--output', output], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(child.status, 0, child.stderr);
  const report = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(report.status, 'DEVIATIONS_FOUND');
  assert.equal(report.policyStatus, 'POLICY_CONFORMANT');
  assert.equal(report.summary.deviationCount, 1);
  assert.equal(report.summary.allowlistedDeviationCount, 1);
  assert.equal(report.summary.conformanceRate, 0.5);
  assert.equal(report.summary.policyConformanceRate, 1);
  assert.equal(report.performanceImpact.delta.averageCycleTimeMs.difference, 0);
  assert.match(child.stdout, /POLICY_CONFORMANT/);
});

test('CLI refuses report path colliding with allowlist and never replaces policy source', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'events.json'), eventLog);
  const modelFile = await writeJson(path.join(dir, 'model.json'), model);
  const allowlistFile = await writeJson(path.join(dir, 'allowlist.json'), allowlist);
  const original = await readFile(allowlistFile, 'utf8');
  const child = spawnSync(process.execPath, [runner, 'process', 'conformance', '--input', input, '--model', modelFile, '--allowlist', allowlistFile, '--output', allowlistFile], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(child.status, 2);
  assert.match(child.stderr, /different from the event log, reference model, and allowlist/);
  assert.equal(await readFile(allowlistFile, 'utf8'), original);
});

test('CLI rejects an overbroad allowlist before writing any report', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'events.json'), eventLog);
  const modelFile = await writeJson(path.join(dir, 'model.json'), model);
  const allowlistFile = await writeJson(path.join(dir, 'allowlist.json'), { schema: 'witness-process-conformance-allowlist.v1', rules: [{ ruleId: 'broad', code: 'TRANSITION_NOT_ALLOWED', reason: 'Too broad.', approvedBy: 'owner', approvalReference: 'EX-1', expiresAt: '2099-01-01T00:00:00Z' }] });
  const output = path.join(dir, 'report.json');
  const child = spawnSync(process.execPath, [runner, 'process', 'conformance', '--input', input, '--model', modelFile, '--allowlist', allowlistFile, '--output', output], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(child.status, 2);
  assert.match(child.stderr, /must specify exactly: from, to/);
  await assert.rejects(readFile(output, 'utf8'), { code: 'ENOENT' });
});


test('CLI reports expired policy exceptions as non-effective and leaves violations blocking', async (t) => {
  const dir = await fixtureDir(t);
  const input = await writeJson(path.join(dir, 'events.json'), eventLog);
  const modelFile = await writeJson(path.join(dir, 'model.json'), model);
  const expired = { ...allowlist, rules: allowlist.rules.map((rule) => ({ ...rule, expiresAt: '2026-10-01T00:00:00Z' })) };
  const allowlistFile = await writeJson(path.join(dir, 'expired-allowlist.json'), expired);
  const output = path.join(dir, 'expired-report.json');
  const child = spawnSync(process.execPath, [runner, 'process', 'conformance', '--input', input, '--model', modelFile, '--allowlist', allowlistFile, '--output', output], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(child.status, 9);
  const report = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(report.allowlist.expiredRuleIds.length, 1);
  assert.equal(report.summary.allowlistedDeviationCount, 0);
  assert.equal(report.policyStatus, 'POLICY_DEVIATIONS_FOUND');
});
