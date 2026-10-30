import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { startDemoApp } from '../examples/claim-check/demo-app.mjs';

// The claim check as a customer runs it (docs/claim-check.md): every step is the CLI, in its own process, against the
// demo application in examples/claim-check. The demo is not an independent system: its faults are planted.

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'witness.js');
const EXAMPLES = path.join(ROOT, 'examples', 'claim-check');

// The child processes keep this run's WITNESS_HOME (one install key for the grant and the scans) and nothing else of the
// host's licence or evidence configuration.
const BASE_ENV = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^WITNESS_(LICENSE|EVIDENCE|UNLICENSED)/.test(key)));
const DEV_ENV = {...BASE_ENV, WITNESS_UNLICENSED_DEV: '1'};

async function cli(args, env = DEV_ENV) {
  try {
    const r = await execFileAsync(process.execPath, [BIN, ...args], {cwd: ROOT, env, timeout: 90_000, maxBuffer: 16 * 1024 * 1024});
    return {code: 0, stdout: r.stdout, stderr: r.stderr};
  } catch (error) {
    return {code: error.code ?? (error.killed ? -1 : 2), stdout: error.stdout || '', stderr: error.stderr || ''};
  }
}

async function launchable() {
  try { const {chromium} = await import('playwright'); const b = await chromium.launch({headless: true}); await b.close(); return true; } catch { return false; }
}

test('claim check through the CLI: consistent, contradiction, replay before and after the fix, the both-wrong limit, tampering and licensing', async (t) => {
  if (!(await launchable())) { t.skip('Playwright Chromium is not installed'); return; }
  const app = await startDemoApp();
  t.after(() => app.close());
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-claim-check-e2e-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));

  // Setup: a working copy, a development licence (outputs are stamped UNLICENSED-DEV) and the operator's evidence key.
  const repo = path.join(root, 'app');
  await fs.mkdir(repo);
  await execFileAsync('git', ['init', '-q'], {cwd: repo});
  const repoUrl = 'https://github.com/example/claim-check-demo';
  let r = await cli(['license', 'dev-create', '--plan', 'pro', '--repo-url', repoUrl, '--output', path.join(root, 'licence'), '--days', '7']);
  assert.equal(r.code, 0, r.stderr);
  const licence = ['--license', path.join(root, 'licence', 'license.json'), '--license-public-key', path.join(root, 'licence', 'public.pem'), '--repo-url', repoUrl];
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  await fs.writeFile(path.join(root, 'evidence.pem'), privateKey.export({type: 'pkcs8', format: 'pem'}), {mode: 0o600});
  await fs.writeFile(path.join(root, 'evidence.pub.pem'), publicKey.export({type: 'spki', format: 'pem'}));
  const sign = ['--evidence-signing-key', path.join(root, 'evidence.pem'), '--evidence-signing-key-id', 'claim-check-demo'];
  const evidenceKey = ['--evidence-public-key', path.join(root, 'evidence.pub.pem')];

  // Authorize: a local grant for the target's origin, bound to the working copy.
  const grant = path.join(root, 'grant.json');
  r = await cli(['target', 'authorize-local', '--url', app.url, '--repo', repo, '--output', grant]);
  assert.equal(r.code, 0, r.stderr);

  const runs = path.join(root, 'runs');
  const bundle = (name) => path.join(runs, name);
  const result = async (name) => JSON.parse(await fs.readFile(path.join(bundle(name), 'result.json'), 'utf8'));
  const scan = (name, mode) => {
    app.setMode(mode);
    return cli(['scan', '--url', app.url, '--local', '--grant', grant, '--repo', repo, ...licence, '--personas', 'guest', '--max-pages', '1',
      '--truth', path.join(EXAMPLES, 'truth.json'), '--write-allowlist', path.join(EXAMPLES, 'declared-reads.json'), '--get-policy', 'declared-only',
      '--readiness-timeout', '3000', ...sign, '--output', bundle(name)]);
  };
  const claims = (name, ...extra) => cli(['claims', 'report', '--bundle', bundle(name), ...evidenceKey, ...extra]);
  const replay = (name, mode, output) => {
    app.setMode(mode);
    return cli(['replay', '--bundle', bundle(name), '--check', 'balance-shown-is-stored', '--persona', 'guest', '--grant', grant, '--local', '--repo', repo,
      ...licence, ...evidenceKey, ...sign, '--output', bundle(output)]);
  };

  // Consistent: the balance and the plan agree with the state read; the credit limit is not on the page, so NOT DECIDED.
  r = await scan('consistent', 'consistent');
  assert.equal(r.code, 0, r.stderr);
  r = await cli(['verify', '--bundle', bundle('consistent'), ...evidenceKey, '--require-evidence-signature']);
  assert.equal(r.code, 0, r.stderr);
  const verified = JSON.parse(r.stdout);
  assert.deepEqual([verified.valid, verified.authenticated, verified.evidenceDigestValid, verified.resultDigestValid, verified.publisherSignature.valid], [true, true, true, true, true]);
  r = await claims('consistent', '--fail-on', 'contradiction');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /3 claim check\(s\): 0 contradiction\(s\), 2 consistent, 1 not decided/);
  assert.match(r.stdout, /the signature verified/);
  assert.match(r.stdout, /UNLICENSED-DEV/);
  r = await claims('consistent', '--fail-on', 'not-decided');
  assert.equal(r.code, 21, 'NOT DECIDED is not a pass');

  // Planted fault: the page shows a balance the state does not hold.
  r = await scan('fault', 'fault');
  assert.equal(r.code, 10, r.stderr);
  const finding = (await result('fault')).findings.find(f => f.code === 'BUSINESS-TRUTH-001');
  assert.ok(finding, 'the scan reports the contradiction');
  assert.deepEqual([finding.evidence?.checkId, finding.severity, finding.confidence], ['balance-shown-is-stored', 'high', 'confirmed']);
  r = await claims('fault', '--fail-on', 'contradiction');
  assert.equal(r.code, 10, r.stderr);
  assert.match(r.stdout, /3 claim check\(s\): 1 contradiction\(s\), 1 consistent, 1 not decided/);

  // Replay the contradiction under the write guard: reproduced while the fault is there, not reproduced once it is fixed.
  r = await replay('fault', 'fault', 'replay-before-fix');
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual([JSON.parse(r.stdout).status, JSON.parse(r.stdout).signed], ['reproduced', true]);
  r = await replay('fault', 'consistent', 'replay-after-fix');
  assert.equal(r.code, 20, r.stderr);
  assert.equal(JSON.parse(r.stdout).status, 'not-reproduced');
  // The report for the customer, with both replays: written once, never over an earlier one.
  const report = path.join(root, 'claim-report.md');
  const withReplays = ['--replay', bundle('replay-before-fix'), '--replay', bundle('replay-after-fix'), '--output', report];
  r = await claims('fault', ...withReplays);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual([JSON.parse(r.stdout).contradictions, JSON.parse(r.stdout).output], [1, report]);
  assert.match(await fs.readFile(report, 'utf8'), /REPRODUCED, NOT REPRODUCED/);
  r = await claims('fault', ...withReplays);
  assert.equal(r.code, 22, r.stderr);
  assert.equal(JSON.parse(r.stdout).code, 'REPORT_OUTPUT_EXISTS');

  // The documented limit: the page and the state read agree on a wrong balance. CONSISTENT means they agree, not that the
  // value is right; only a read of an independent source (here the demo's ledger, which WITNESS is not given) shows it.
  r = await scan('both-wrong', 'both-wrong');
  assert.equal(r.code, 0, r.stderr);
  r = await claims('both-wrong', '--fail-on', 'contradiction');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /0 contradiction\(s\), 2 consistent/);
  assert.equal((await (await fetch(app.url + 'internal/ledger')).json()).balance, 120);

  // Tampering: a contradiction removed from result.json after the scan is refused by every command that reads the bundle.
  await fs.cp(bundle('fault'), bundle('tampered'), {recursive: true});
  const edited = await result('tampered');
  edited.findings = edited.findings.filter(f => f.code !== 'BUSINESS-TRUTH-001');
  await fs.writeFile(path.join(bundle('tampered'), 'result.json'), JSON.stringify(edited, null, 2));
  r = await cli(['verify', '--bundle', bundle('tampered'), ...evidenceKey, '--require-evidence-signature']);
  assert.equal(r.code, 11, r.stderr);
  assert.ok(JSON.parse(r.stdout).failures.includes('manifest resultSha256 mismatch'));
  r = await claims('tampered', '--fail-on', 'contradiction');
  assert.equal(r.code, 11, r.stderr);
  r = await cli(['gate', '--bundle', bundle('tampered'), ...evidenceKey]);
  assert.equal(r.code, 2, r.stderr);
  assert.match(r.stderr, /resultSha256 mismatch/);

  // Licensing: no licence, or a development licence outside development mode, is refused before anything is scanned.
  r = await cli(['scan', '--url', app.url, '--local', '--grant', grant, '--repo', repo, '--repo-url', repoUrl, '--personas', 'guest', '--max-pages', '1', '--output', bundle('no-licence')]);
  assert.equal(r.code, 13, r.stderr);
  r = await cli(['scan', '--url', app.url, '--local', '--grant', grant, '--repo', repo, ...licence, '--personas', 'guest', '--max-pages', '1', '--output', bundle('dev-licence-outside-dev')], BASE_ENV);
  assert.equal(r.code, 13, r.stderr);

  // The write guard: the page's POST beacon was blocked in every scan and replay; only reads reached the application.
  assert.ok((await result('fault')).writeGuard.blockedWrites >= 1);
  assert.deepEqual(app.requests.filter(x => !['GET', 'HEAD'].includes(x.method)), []);
});
