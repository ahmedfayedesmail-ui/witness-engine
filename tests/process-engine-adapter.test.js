import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildProcessEngineManifest } from '../src/process-engine-contract.js';
import { discoverDfgWithRust4Pm, MAX_RUST4PM_STDIO_BYTES, ProcessEngineAdapterError, probeRust4PmEngine } from '../src/process-rust4pm-adapter.js';
import { runProcessCommand } from '../src/process-cli.js';

async function fixtureDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'witness-engine-contract-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function fakeSpawn({ stdout = '', stderr = '', onInvoke = async () => {}, exitCode = 0, neverClose = false } = {}) {
  const calls = [];
  const children = [];
  const spawnImpl = (command, args, options) => {
    calls.push({ command, args: [...args], options });
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.killedWith = null;
    child.kill = (signal) => { child.killedWith = signal; return true; };
    children.push(child);
    if (!neverClose) {
      setImmediate(async () => {
        try {
          await onInvoke({ command, args, options });
          if (stdout) child.stdout.write(stdout);
          if (stderr) child.stderr.write(stderr);
          child.stdout.end();
          child.stderr.end();
          setImmediate(() => child.emit('close', exitCode, null));
        } catch (error) {
          child.emit('error', error);
        }
      });
    }
    return child;
  };
  return { spawnImpl, calls, children };
}

const DFG = { nodes: [{ activity: 'Created' }, { activity: 'Approved' }], edges: [{ from: 'Created', to: 'Approved', frequency: 1 }] };

test('engine manifest distinguishes native tested capabilities from optional unprobed Rust4PM', () => {
  const manifest = buildProcessEngineManifest();
  assert.equal(manifest.schema, 'witness-process-engine-manifest.v1');
  assert.equal(manifest.deploymentScope, 'witness-repository-working-copy');
  assert.equal(manifest.witnessRepositoryIntegrated, true);
  assert.equal(manifest.productionReady, false);
  assert.equal(manifest.engines[0].productionReady, false);
  assert.match(manifest.engines[0].evidence, /does not establish canonical-branch acceptance or production readiness/);
  assert.equal(manifest.engines[0].status, 'available');
  assert.ok(manifest.engines[0].capabilities.includes('insights.evidence-linked-plain-language-en-es-ar'));
  assert.equal(manifest.engines[1].status, 'not-probed');
  assert.equal(manifest.engines[1].productionReady, false);
  assert.equal(manifest.policy.autoInstallExternalBinaries, false);
  assert.equal(manifest.policy.invokeThroughShell, false);
  assert.equal(manifest.policy.fallbackOnFailure, false);
});

test('Rust4PM probe confirms only capabilities actually advertised by the executable', async () => {
  const fake = fakeSpawn({ stdout: 'r4pm commands:\n  num_events\n  discover_dfg\n' });
  const probe = await probeRust4PmEngine({ binaryPath: '/opt/bin/r4pm', spawnImpl: fake.spawnImpl, env: { PATH: '/bin', OPENAI_API_KEY: 'must-not-pass' } });
  assert.equal(probe.available, true);
  assert.equal(probe.version, null);
  assert.equal(probe.versionVerified, false);
  assert.deepEqual(probe.operationalCapabilities, ['case-centric.dfg-discovery', 'event-log.count']);
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].options.shell, false);
  assert.equal(fake.calls[0].options.env.OPENAI_API_KEY, undefined);
  assert.equal(fake.calls[0].options.env.PATH, '/bin');
});

test('Rust4PM probe reports unavailable cleanly if executable fails to start', async () => {
  const probe = await probeRust4PmEngine({ binaryPath: '/missing/r4pm', spawnImpl: () => { throw Object.assign(new Error('not found'), { code: 'ENOENT' }); } });
  assert.equal(probe.available, false);
  assert.deepEqual(probe.operationalCapabilities, []);
  assert.equal(probe.productionReady, false);
  assert.equal(probe.errorCode, 'RUST4PM_SPAWN_FAILED');
});

test('Rust4PM DFG adapter calls only the fixed, shell-free XES discovery operation and produces provenance', async (t) => {
  const dir = await fixtureDir(t);
  const input = path.join(dir, 'orders.xes');
  const tempRoot = path.join(dir, 'temporary');
  await import('node:fs/promises').then(({ mkdir }) => mkdir(tempRoot));
  const source = '<?xml version="1.0"?><log><trace/></log>\n';
  await writeFile(input, source, 'utf8');
  const before = await readFile(input, 'utf8');
  const fake = fakeSpawn({ onInvoke: async ({ args }) => writeFile(args.at(-1), JSON.stringify(DFG), 'utf8') });
  const result = await discoverDfgWithRust4Pm(input, {
    binaryPath: '/opt/bin/r4pm', spawnImpl: fake.spawnImpl, tempRoot,
    env: { PATH: '/opt/bin', WITNESS_SECRET: 'must-not-pass' }
  });
  assert.equal(result.schema, 'witness-process-engine-result.v1');
  assert.equal(result.engineId, 'rust4pm');
  assert.equal(result.operation, 'case-centric.dfg-discovery');
  assert.equal(result.status, 'produced-unverified-result');
  assert.equal(result.outputValidation.schemaValidated, false);
  assert.equal(result.input.format, 'xes');
  assert.equal(result.input.basename, 'orders.xes');
  assert.match(result.input.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(result.result, DFG);
  assert.equal(result.versionVerified, false);
  assert.equal(fake.calls[0].options.shell, false);
  assert.equal(fake.calls[0].options.env.WITNESS_SECRET, undefined);
  assert.equal(fake.calls[0].args[0], 'discover_dfg');
  assert.equal(fake.calls[0].args[1], '--event_log');
  assert.equal(await readFile(input, 'utf8'), before);
  assert.deepEqual(await readdir(tempRoot), [], 'temporary engine output was cleaned up');
});

test('Rust4PM adapter fails closed on unsupported formats and missing engine artifacts', async (t) => {
  const dir = await fixtureDir(t);
  const csv = path.join(dir, 'orders.csv');
  await writeFile(csv, 'a,b\n1,2\n', 'utf8');
  await assert.rejects(discoverDfgWithRust4Pm(csv, { spawnImpl: fakeSpawn().spawnImpl }), (error) => error instanceof ProcessEngineAdapterError && error.code === 'RUST4PM_INPUT_FORMAT_UNSUPPORTED');

  const xes = path.join(dir, 'orders.xes');
  await writeFile(xes, '<log/>', 'utf8');
  const fake = fakeSpawn();
  await assert.rejects(discoverDfgWithRust4Pm(xes, { spawnImpl: fake.spawnImpl, tempRoot: dir }), (error) => error instanceof ProcessEngineAdapterError && error.code === 'RUST4PM_OUTPUT_MISSING');
});

test('Rust4PM adapter rejects malformed JSON output and non-zero engine exits', async (t) => {
  const dir = await fixtureDir(t);
  const xes = path.join(dir, 'orders.xes');
  await writeFile(xes, '<log/>', 'utf8');
  const invalidJson = fakeSpawn({ onInvoke: async ({ args }) => writeFile(args.at(-1), '{broken', 'utf8') });
  await assert.rejects(discoverDfgWithRust4Pm(xes, { spawnImpl: invalidJson.spawnImpl, tempRoot: dir }), (error) => error.code === 'RUST4PM_OUTPUT_JSON_INVALID');
  const nonZero = fakeSpawn({ stderr: 'upstream failed', exitCode: 4 });
  await assert.rejects(discoverDfgWithRust4Pm(xes, { spawnImpl: nonZero.spawnImpl, tempRoot: dir }), (error) => error.code === 'RUST4PM_NONZERO_EXIT' && /upstream failed/.test(error.details.stderr));
});

test('Rust4PM adapter enforces timeout and terminates the child process', async (t) => {
  const dir = await fixtureDir(t);
  const xes = path.join(dir, 'orders.xes');
  await writeFile(xes, '<log/>', 'utf8');
  const fake = fakeSpawn({ neverClose: true });
  await assert.rejects(discoverDfgWithRust4Pm(xes, { spawnImpl: fake.spawnImpl, tempRoot: dir, timeoutMs: 100 }), (error) => error.code === 'RUST4PM_TIMEOUT');
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.children[0].killedWith, 'SIGKILL');
});

test('process CLI engine list/probe expose truthfully scoped engine status', async () => {
  const output = [];
  assert.equal(await runProcessCommand(['engine', 'list'], { stdout: (value) => output.push(value) }), 0);
  const manifest = JSON.parse(output.at(-1));
  assert.equal(manifest.engines[1].status, 'not-probed');
  const fake = fakeSpawn({ stdout: 'r4pm commands:\n  discover_dfg\n' });
  const probeOutput = [];
  assert.equal(await runProcessCommand(['engine', 'probe', '--binary', '/opt/bin/r4pm'], { stdout: (value) => probeOutput.push(value), processEngine: { spawnImpl: fake.spawnImpl } }), 0);
  const probed = JSON.parse(probeOutput.at(-1));
  assert.equal(probed.probe.operationalCapabilities[0], 'case-centric.dfg-discovery');
  assert.equal(probed.manifest.engines[1].productionReady, false);
});

test('process CLI discover-dfg writes its report without modifying the source or silently overriding outputs', async (t) => {
  const dir = await fixtureDir(t);
  const input = path.join(dir, 'orders.xes');
  const output = path.join(dir, 'dfg.json');
  await writeFile(input, '<log/>', 'utf8');
  const fake = fakeSpawn({ onInvoke: async ({ args }) => writeFile(args.at(-1), JSON.stringify(DFG), 'utf8') });
  const stdout = [];
  const code = await runProcessCommand(['engine', 'discover-dfg', '--input', input, '--output', output, '--binary', '/opt/bin/r4pm'], {
    stdout: (value) => stdout.push(value), processEngine: { spawnImpl: fake.spawnImpl, tempRoot: dir }
  });
  const artifact = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(code, 10, 'JSON-only output is written for diagnosis but not treated as a validated engine result');
  assert.equal(artifact.status, 'produced-unverified-result');
  assert.equal(artifact.operation, 'case-centric.dfg-discovery');
  assert.equal(JSON.parse(stdout.at(-1)).output, output);
  assert.equal(await readFile(input, 'utf8'), '<log/>');
  await assert.rejects(runProcessCommand(['engine', 'discover-dfg', '--input', input, '--output', output, '--binary', '/opt/bin/r4pm'], {
    stdout: () => {}, processEngine: { spawnImpl: fake.spawnImpl, tempRoot: dir }
  }), /Output already exists/);
});

test('process CLI rejects invalid external engine options and does not run a command from user-supplied arguments', async () => {
  const fake = fakeSpawn({ stdout: 'discover_dfg' });
  await assert.rejects(runProcessCommand(['engine', 'probe', '--shell', 'echo hello'], { stdout: () => {}, processEngine: { spawnImpl: fake.spawnImpl } }), /Unknown option/);
  await assert.rejects(runProcessCommand(['engine', 'probe', '--timeout-ms', '1'], { stdout: () => {}, processEngine: { spawnImpl: fake.spawnImpl } }), /timeout-ms must be an integer/);
  await assert.rejects(runProcessCommand(['engine', 'discover-dfg', '--input', '/tmp/a.xes', '--output', '/tmp/a.json', '--timeout-ms', '1'], { stdout: () => {}, processEngine: { spawnImpl: fake.spawnImpl } }), /timeout-ms must be an integer/);
  assert.equal(fake.calls.length, 0);
});


test('Rust4PM adapter rejects symlink inputs before invoking the engine', async (t) => {
  const dir = await fixtureDir(t);
  const target = path.join(dir, 'real.xes');
  const link = path.join(dir, 'linked.xes');
  await writeFile(target, '<log/>', 'utf8');
  await symlink(target, link);
  const fake = fakeSpawn({ onInvoke: async ({ args }) => writeFile(args.at(-1), JSON.stringify(DFG), 'utf8') });
  await assert.rejects(discoverDfgWithRust4Pm(link, { spawnImpl: fake.spawnImpl, tempRoot: dir }), (error) => error.code === 'RUST4PM_INPUT_NOT_REGULAR_FILE');
  assert.equal(fake.calls.length, 0);
});

test('Rust4PM adapter detects same-size source mutation while engine is running', async (t) => {
  const dir = await fixtureDir(t);
  const input = path.join(dir, 'orders.xes');
  await writeFile(input, '<log/>', 'utf8');
  const fake = fakeSpawn({ onInvoke: async ({ args }) => {
    await writeFile(args[2], '<LOG/>', 'utf8'); // mutate the private engine snapshot, not the source file
    await writeFile(args.at(-1), JSON.stringify(DFG), 'utf8');
  } });
  await assert.rejects(discoverDfgWithRust4Pm(input, { spawnImpl: fake.spawnImpl, tempRoot: dir }), (error) => error.code === 'RUST4PM_INPUT_CHANGED');
  assert.equal(await readFile(input, 'utf8'), '<log/>', 'the adapter never grants the engine the mutable source path');
});

test('Rust4PM probe bounds subprocess stdout and reports capability as unavailable on overflow', async () => {
  const hugeOutput = 'x'.repeat(MAX_RUST4PM_STDIO_BYTES + 10);
  const fake = fakeSpawn({ stdout: hugeOutput });
  const probe = await probeRust4PmEngine({ binaryPath: '/opt/bin/r4pm', spawnImpl: fake.spawnImpl });
  assert.equal(probe.available, false);
  assert.equal(probe.errorCode, 'RUST4PM_STDOUT_LIMIT_EXCEEDED');
  assert.deepEqual(probe.operationalCapabilities, []);
});
