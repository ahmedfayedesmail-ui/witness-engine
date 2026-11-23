import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { spawn } from 'node:child_process';
import { copyFile, lstat, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PROCESS_ENGINE_IDS, PROCESS_ENGINE_RESULT_SCHEMA } from './process-engine-contract.js';

export const RUST4PM_ADAPTER_SCHEMA = 'witness-rust4pm-adapter.v1';
export const DEFAULT_RUST4PM_TIMEOUT_MS = 60_000;
export const MAX_RUST4PM_INPUT_BYTES = 100 * 1024 * 1024;
export const MAX_RUST4PM_STDIO_BYTES = 1024 * 1024;
export const MAX_RUST4PM_OUTPUT_BYTES = 25 * 1024 * 1024;

export class ProcessEngineAdapterError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ProcessEngineAdapterError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function fail(code, message, details) {
  throw new ProcessEngineAdapterError(code, message, details);
}

function safeLabel(value) {
  return String(value ?? '').replace(/[\r\n\t]/g, ' ').slice(0, 240);
}

function configuredBinary(binaryPath) {
  const value = binaryPath ?? process.env.WITNESS_RUST4PM_BIN ?? 'r4pm';
  if (typeof value !== 'string' || !value.trim()) fail('RUST4PM_BINARY_INVALID', 'Rust4PM executable must be a non-empty path or command name.');
  if (value.includes('\0')) fail('RUST4PM_BINARY_INVALID', 'Rust4PM executable contains a NUL character.');
  return value;
}

function allowedEnvironment(source = process.env) {
  const result = {};
  for (const key of ['PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL']) {
    if (typeof source[key] === 'string') result[key] = source[key];
  }
  result.LANG ??= 'C';
  result.LC_ALL ??= 'C';
  return result;
}

async function validateInputFile(inputPath, { extensions, maxBytes }) {
  if (typeof inputPath !== 'string' || !inputPath.trim()) fail('RUST4PM_INPUT_REQUIRED', 'A non-empty input file path is required.');
  const resolved = path.resolve(inputPath);
  let info;
  try {
    info = await lstat(resolved);
  } catch (error) {
    fail('RUST4PM_INPUT_READ_FAILED', `Could not inspect the input file: ${safeLabel(error.message)}`);
  }
  if (info.isSymbolicLink() || !info.isFile()) fail('RUST4PM_INPUT_NOT_REGULAR_FILE', 'Input must be a regular, non-symlink file.');
  if (info.size < 1) fail('RUST4PM_INPUT_EMPTY', 'Input file must not be empty.');
  if (info.size > maxBytes) fail('RUST4PM_INPUT_LIMIT_EXCEEDED', `Input exceeds the ${maxBytes}-byte engine-adapter limit.`, { actual: info.size, limit: maxBytes });
  const name = path.basename(resolved).toLowerCase();
  if (!extensions.some((extension) => name.endsWith(extension))) {
    fail('RUST4PM_INPUT_FORMAT_UNSUPPORTED', `Input must use one of these file extensions: ${extensions.join(', ')}.`);
  }
  return { path: resolved, bytes: info.size, basename: path.basename(resolved) };
}

function runChild(binary, args, {
  spawnImpl = spawn,
  timeoutMs = DEFAULT_RUST4PM_TIMEOUT_MS,
  stdioLimit = MAX_RUST4PM_STDIO_BYTES,
  env = process.env,
  cwd = undefined
} = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 10 * 60 * 1000) {
    return Promise.reject(new ProcessEngineAdapterError('RUST4PM_TIMEOUT_INVALID', 'timeoutMs must be an integer from 100 through 600000.'));
  }
  return new Promise((resolve, reject) => {
    let child;
    let settled = false;
    let timedOut = false;
    let overflow = false;
    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;
    let stderrBytes = 0;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve(value);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try { child?.kill('SIGKILL'); } catch {}
      finish(new ProcessEngineAdapterError('RUST4PM_TIMEOUT', `Rust4PM exceeded the ${timeoutMs} ms execution timeout.`, { timeoutMs }));
    }, timeoutMs);
    try {
      child = spawnImpl(binary, args, {
        cwd,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: allowedEnvironment(env)
      });
    } catch (error) {
      finish(new ProcessEngineAdapterError('RUST4PM_SPAWN_FAILED', `Could not start the configured Rust4PM executable: ${safeLabel(error.message)}`));
      return;
    }
    child.stdout?.on('data', (chunk) => {
      stdoutBytes += Buffer.byteLength(chunk);
      if (stdoutBytes > stdioLimit) {
        overflow = true;
        try { child.kill('SIGKILL'); } catch {}
        finish(new ProcessEngineAdapterError('RUST4PM_STDOUT_LIMIT_EXCEEDED', 'Rust4PM stdout exceeded the configured output limit.', { limit: stdioLimit }));
        return;
      }
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk) => {
      stderrBytes += Buffer.byteLength(chunk);
      if (stderrBytes > stdioLimit) {
        overflow = true;
        try { child.kill('SIGKILL'); } catch {}
        finish(new ProcessEngineAdapterError('RUST4PM_STDERR_LIMIT_EXCEEDED', 'Rust4PM stderr exceeded the configured output limit.', { limit: stdioLimit }));
        return;
      }
      stderr += chunk.toString('utf8');
    });
    child.once('error', (error) => finish(new ProcessEngineAdapterError('RUST4PM_SPAWN_FAILED', `Could not execute Rust4PM: ${safeLabel(error.message)}`)));
    child.once('close', (code, signal) => {
      if (settled || timedOut || overflow) return;
      if (code !== 0) {
        finish(new ProcessEngineAdapterError('RUST4PM_NONZERO_EXIT', `Rust4PM exited with code ${code ?? 'unknown'}${signal ? ` (${signal})` : ''}.`, {
          exitCode: code ?? null,
          signal: signal ?? null,
          stderr: safeLabel(stderr)
        }));
        return;
      }
      finish(null, { stdout, stderr, exitCode: code });
    });
  });
}

async function sha256File(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

function extractCapabilities(helpText) {
  const capabilities = [];
  if (/\bdiscover_dfg\b/.test(helpText)) capabilities.push('case-centric.dfg-discovery');
  if (/\bnum_events\b/.test(helpText)) capabilities.push('event-log.count');
  if (/\bocel\b/i.test(helpText)) capabilities.push('ocel.cli-surface');
  return capabilities;
}

export async function probeRust4PmEngine({ binaryPath, timeoutMs = 10_000, spawnImpl = spawn, env = process.env } = {}) {
  const executable = configuredBinary(binaryPath);
  try {
    const result = await runChild(executable, [], { spawnImpl, timeoutMs, stdioLimit: MAX_RUST4PM_STDIO_BYTES, env });
    const helpText = `${result.stdout}\n${result.stderr}`;
    const capabilities = extractCapabilities(helpText);
    return {
      schema: 'witness-process-engine-probe.v1',
      engineId: PROCESS_ENGINE_IDS.rust4pm,
      available: true,
      executable,
      version: null,
      versionVerified: false,
      advertisedCommandCount: (helpText.match(/^\s*[a-z][a-z0-9_]+\b/gim) ?? []).length,
      operationalCapabilities: capabilities,
      productionReady: false,
      reason: capabilities.includes('case-centric.dfg-discovery')
        ? 'Executable answered the probe and advertised discover_dfg; exact version is unverified.'
        : 'Executable answered the probe, but no known capability was confirmed.'
    };
  } catch (error) {
    return {
      schema: 'witness-process-engine-probe.v1',
      engineId: PROCESS_ENGINE_IDS.rust4pm,
      available: false,
      executable,
      version: null,
      versionVerified: false,
      operationalCapabilities: [],
      productionReady: false,
      reason: error.code === 'RUST4PM_SPAWN_FAILED' ? 'Executable could not be started.' : safeLabel(error.message),
      errorCode: error.code ?? 'RUST4PM_PROBE_FAILED'
    };
  }
}

/**
 * Invoke the documented r4pm `discover_dfg --event_log <XES> <output>` path.
 * The external engine is opt-in, never receives the caller's full environment,
 * and runs with shell=false in a private temporary directory.
 */
export async function discoverDfgWithRust4Pm(inputPath, {
  binaryPath,
  timeoutMs = DEFAULT_RUST4PM_TIMEOUT_MS,
  spawnImpl = spawn,
  env = process.env,
  tempRoot = os.tmpdir()
} = {}) {
  const input = await validateInputFile(inputPath, { extensions: ['.xes'], maxBytes: MAX_RUST4PM_INPUT_BYTES });
  const executable = configuredBinary(binaryPath);
  let directory;
  try {
    directory = await mkdtemp(path.join(tempRoot, 'witness-rust4pm-'));
  } catch (error) {
    fail('RUST4PM_TEMP_DIR_FAILED', `Could not create private temporary directory: ${safeLabel(error.message)}`);
  }
  const snapshotPath = path.join(directory, input.basename);
  const outputPath = path.join(directory, 'dfg.json');
  try {
    const sourceHashBeforeCopy = await sha256File(input.path);
    await copyFile(input.path, snapshotPath);
    const snapshotInfo = await lstat(snapshotPath);
    if (snapshotInfo.isSymbolicLink() || !snapshotInfo.isFile() || snapshotInfo.size !== input.bytes) {
      fail('RUST4PM_INPUT_SNAPSHOT_INVALID', 'Could not create a stable regular-file snapshot of the XES input.');
    }
    const inputHash = await sha256File(snapshotPath);
    const sourceHashAfterCopy = await sha256File(input.path);
    if (sourceHashBeforeCopy !== sourceHashAfterCopy || inputHash !== sourceHashAfterCopy) {
      fail('RUST4PM_INPUT_CHANGED', 'Input contents changed while the private snapshot was being created; no engine result will be accepted.');
    }
    const result = await runChild(executable, ['discover_dfg', '--event_log', snapshotPath, outputPath], {
      spawnImpl, timeoutMs, stdioLimit: MAX_RUST4PM_STDIO_BYTES, env, cwd: directory
    });
    let outputInfo;
    try {
      outputInfo = await lstat(outputPath);
    } catch {
      fail('RUST4PM_OUTPUT_MISSING', 'Rust4PM exited successfully but did not create the expected DFG output file.');
    }
    if (outputInfo.isSymbolicLink() || !outputInfo.isFile()) fail('RUST4PM_OUTPUT_INVALID', 'Rust4PM output must be a regular, non-symlink file.');
    if (outputInfo.size < 1 || outputInfo.size > MAX_RUST4PM_OUTPUT_BYTES) {
      fail('RUST4PM_OUTPUT_LIMIT_INVALID', `Rust4PM output must be between 1 and ${MAX_RUST4PM_OUTPUT_BYTES} bytes.`, { actual: outputInfo.size, limit: MAX_RUST4PM_OUTPUT_BYTES });
    }
    const raw = await readFile(outputPath, 'utf8');
    let dfg;
    try { dfg = JSON.parse(raw); } catch (error) {
      fail('RUST4PM_OUTPUT_JSON_INVALID', `Rust4PM DFG output was not valid JSON: ${safeLabel(error.message)}`);
    }
    if (!dfg || typeof dfg !== 'object') fail('RUST4PM_OUTPUT_SHAPE_INVALID', 'Rust4PM DFG output must be a JSON object or array.');
    const snapshotAfterHash = await sha256File(snapshotPath);
    if (snapshotAfterHash !== inputHash) fail('RUST4PM_INPUT_CHANGED', 'Rust4PM altered the private input snapshot while processing it; discard this result.');
    return {
      schema: PROCESS_ENGINE_RESULT_SCHEMA,
      adapterSchema: RUST4PM_ADAPTER_SCHEMA,
      engineId: PROCESS_ENGINE_IDS.rust4pm,
      operation: 'case-centric.dfg-discovery',
      status: 'produced-unverified-result',
      comparable: null,
      outputValidation: {
        status: 'json-syntax-only',
        schemaValidated: false,
        reason: 'The exact upstream serialized DFG shape is not pinned to a verified runtime version in this recovery environment.'
      },
      engineVersion: null,
      versionVerified: false,
      input: { basename: input.basename, bytes: input.bytes, sha256: inputHash, format: 'xes' },
      result: dfg,
      process: { exitCode: result.exitCode, stderr: safeLabel(result.stderr) || null },
      limitations: [
        'Rust4PM runtime version has not been verified or pinned.',
        'The output is syntax-checked JSON only; schema validation and capability contract tests are still required.',
        'This operation returns the upstream DFG artifact only; it does not imply conformance, root-cause or causal proof.',
        'The output has not been independently benchmarked against a reference corpus.'
      ]
    };
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}
