import { randomUUID } from 'node:crypto';
import { open, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import {
  PROCESS_ANALYSIS_SCHEMA,
  PROCESS_VARIANT_DRIFT_SCHEMA,
  normalizeProcessAnalysis,
  fingerprintProcessAnalysis,
  compareProcessVariantDrift
} from './process-variant-drift.js';

export const PROCESS_BASELINE_SCHEMA = 'witness-process-baseline.v1';
export const PROCESS_BASELINE_VERSION = 1;
export const MAX_BASELINE_RUNS = 50;
export const MAX_DRIFT_ENTRIES = 5_000;
export const MAX_BASELINE_BYTES = 20 * 1024 * 1024;

export class ProcessBaselineError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ProcessBaselineError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function fail(code, message, details) {
  throw new ProcessBaselineError(code, message, details);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function resolveRunId(analysis, explicitRunId) {
  const runId = explicitRunId ?? analysis.runId;
  if (typeof runId !== 'string' || runId.trim().length === 0 || runId.length > 256) {
    fail('BASELINE_RUN_ID_REQUIRED', 'A non-empty runId is required in the analysis or options.');
  }
  return runId;
}

function analysisWithRunId(analysis, runId) {
  return { ...analysis, runId };
}

function summaryFromAnalysis(analysis) {
  return {
    totalCases: analysis.summary.totalCases,
    variantCount: analysis.summary.variantCount
  };
}

function driftEntryCount(baseline) {
  return baseline.runs.reduce((sum, run) => sum + (run.comparison?.entries?.length ?? 0), 0);
}

function buildRunRecord(analysis, runId, { baseline = false, comparison = null } = {}) {
  const normalized = analysisWithRunId(analysis, runId);
  return {
    runId,
    observedAt: normalized.observedAt ?? null,
    analysisFingerprint: fingerprintProcessAnalysis(normalized),
    summary: summaryFromAnalysis(normalized),
    baseline,
    comparison
  };
}

function validateRunRecord(run, index, seenRunIds) {
  if (!isRecord(run)) fail('BASELINE_RUNS_INVALID', `Baseline run at index ${index} must be an object.`);
  if (typeof run.runId !== 'string' || run.runId.trim().length === 0 || run.runId.length > 256) {
    fail('BASELINE_RUNS_INVALID', `Baseline run at index ${index} has an invalid runId.`);
  }
  if (seenRunIds.has(run.runId)) fail('BASELINE_RUNS_INVALID', `Duplicate baseline runId: ${run.runId}.`);
  seenRunIds.add(run.runId);
  if (run.observedAt !== null && run.observedAt !== undefined
      && (typeof run.observedAt !== 'string' || !Number.isFinite(Date.parse(run.observedAt)))) {
    fail('BASELINE_RUNS_INVALID', `Baseline run ${run.runId} has an invalid observedAt timestamp.`);
  }
  if (typeof run.analysisFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(run.analysisFingerprint)) {
    fail('BASELINE_RUNS_INVALID', `Baseline run ${run.runId} has an invalid analysis fingerprint.`);
  }
  if (!isRecord(run.summary)
      || !Number.isSafeInteger(run.summary.totalCases) || run.summary.totalCases < 0
      || !Number.isSafeInteger(run.summary.variantCount) || run.summary.variantCount < 0) {
    fail('BASELINE_RUNS_INVALID', `Baseline run ${run.runId} has an invalid summary.`);
  }
  if (typeof run.baseline !== 'boolean') fail('BASELINE_RUNS_INVALID', `Baseline run ${run.runId} must declare baseline as a boolean.`);
  if (index === 0) {
    if (run.baseline !== true || run.comparison !== null) {
      fail('BASELINE_RUNS_INVALID', 'The first baseline history entry must be marked baseline and have no comparison.');
    }
  } else {
    if (run.baseline !== false || !isRecord(run.comparison)) {
      fail('BASELINE_RUNS_INVALID', `Non-initial run ${run.runId} must include a comparison record.`);
    }
    if (run.comparison.schema !== PROCESS_VARIANT_DRIFT_SCHEMA
        || run.comparison.status !== 'COMPARABLE'
        || run.comparison.comparable !== true
        || !Array.isArray(run.comparison.entries)) {
      fail('BASELINE_RUNS_INVALID', `Run ${run.runId} contains an invalid or non-comparable comparison.`);
    }
  }
}

/** Validate a persisted baseline without mutating the caller's object. */
export function validateProcessBaseline(baseline) {
  if (!isRecord(baseline)) fail('BASELINE_SCHEMA_INVALID', 'Process baseline must be a JSON object.');
  if (baseline.schema !== PROCESS_BASELINE_SCHEMA || baseline.version !== PROCESS_BASELINE_VERSION) {
    fail('BASELINE_SCHEMA_INVALID', `Expected ${PROCESS_BASELINE_SCHEMA} version ${PROCESS_BASELINE_VERSION}.`);
  }
  if (typeof baseline.baselineRunId !== 'string' || baseline.baselineRunId.trim().length === 0) {
    fail('BASELINE_REQUIRED', 'Baseline must identify its immutable original run.');
  }
  if (!isRecord(baseline.baselineRun) || !isRecord(baseline.baselineRun.analysis)) {
    fail('NO_BASELINE_RUN', 'The immutable original baseline analysis is missing.');
  }
  if (!Array.isArray(baseline.runs) || baseline.runs.length < 1) {
    fail('BASELINE_RUNS_INVALID', 'Baseline history must contain at least the original run.');
  }
  if (baseline.runs.length > MAX_BASELINE_RUNS) {
    fail('BASELINE_RUN_LIMIT_EXCEEDED', `Baseline contains more than ${MAX_BASELINE_RUNS} runs.`);
  }

  let normalizedAnchor;
  try {
    normalizedAnchor = normalizeProcessAnalysis(baseline.baselineRun.analysis);
  } catch (error) {
    fail('BASELINE_SCHEMA_INVALID', `Original baseline analysis is invalid: ${error.message}`, { causeCode: error.code });
  }
  if (normalizedAnchor.runId !== baseline.baselineRunId || baseline.baselineRun.runId !== baseline.baselineRunId) {
    fail('BASELINE_SCHEMA_INVALID', 'baselineRunId must match the immutable original analysis runId.');
  }
  const normalizedAnchorWithId = analysisWithRunId(normalizedAnchor, baseline.baselineRunId);
  const anchorFingerprint = fingerprintProcessAnalysis(normalizedAnchorWithId);
  if (baseline.baselineRun.analysisFingerprint !== anchorFingerprint) {
    fail('BASELINE_SCHEMA_INVALID', 'The immutable original baseline fingerprint does not match its analysis.');
  }
  if (baseline.baselineRun.observedAt !== (normalizedAnchor.observedAt ?? null)) {
    fail('BASELINE_SCHEMA_INVALID', 'The original baseline observedAt does not match its analysis provenance.');
  }

  const seenRunIds = new Set();
  for (let index = 0; index < baseline.runs.length; index += 1) validateRunRecord(baseline.runs[index], index, seenRunIds);
  if (baseline.runs[0].runId !== baseline.baselineRunId) {
    fail('BASELINE_RUNS_INVALID', 'The first history entry must be the immutable original baseline run.');
  }
  if (baseline.runs[0].analysisFingerprint !== anchorFingerprint) {
    fail('BASELINE_RUNS_INVALID', 'The original baseline history fingerprint does not match the anchor.');
  }
  if (baseline.runs[0].observedAt !== (normalizedAnchor.observedAt ?? null)
      || baseline.runs[0].summary.totalCases !== normalizedAnchor.summary.totalCases
      || baseline.runs[0].summary.variantCount !== normalizedAnchor.summary.variantCount) {
    fail('BASELINE_RUNS_INVALID', 'The original baseline timeline summary does not match its immutable analysis.');
  }
  for (const run of baseline.runs.slice(1)) {
    if (run.comparison.baselineRunId !== baseline.baselineRunId
        || run.comparison.previousRunId !== baseline.baselineRunId
        || run.comparison.currentRunId !== run.runId) {
      fail('BASELINE_RUNS_INVALID', `Run ${run.runId} was not compared against the original baseline anchor.`);
    }
  }
  if (seenRunIds.size !== baseline.runs.length) fail('BASELINE_RUNS_INVALID', 'Baseline history contains duplicate run IDs.');

  const totalDriftEntries = driftEntryCount(baseline);
  if (totalDriftEntries > MAX_DRIFT_ENTRIES) {
    fail('DRIFT_LIMIT_EXCEEDED', `Baseline history contains more than ${MAX_DRIFT_ENTRIES} drift entries.`);
  }

  // Keep the analysis schema import visible in the contract: all snapshots use the canonical schema.
  if (normalizedAnchor.schema !== PROCESS_ANALYSIS_SCHEMA) fail('BASELINE_SCHEMA_INVALID', 'Unsupported baseline analysis schema.');
  return true;
}

export function createInitialProcessBaseline(analysis, options = {}) {
  let normalized;
  try {
    normalized = normalizeProcessAnalysis(analysis);
  } catch (error) {
    fail(error.code === 'PROCESS_ANALYSIS_INCOMPLETE' ? 'PROCESS_ANALYSIS_INCOMPLETE' : 'BASELINE_SCHEMA_INVALID',
      `Cannot initialize process baseline: ${error.message}`, { causeCode: error.code });
  }
  const runId = resolveRunId(normalized, options.runId);
  normalized = analysisWithRunId(normalized, runId);
  const runRecord = buildRunRecord(normalized, runId, { baseline: true });
  const baseline = {
    schema: PROCESS_BASELINE_SCHEMA,
    version: PROCESS_BASELINE_VERSION,
    baselineRunId: runId,
    baselineRun: {
      runId,
      observedAt: normalized.observedAt ?? null,
      analysisFingerprint: runRecord.analysisFingerprint,
      analysis: normalized
    },
    runs: [runRecord]
  };
  validateProcessBaseline(baseline);
  return baseline;
}

export function compareToProcessBaseline(baseline, currentAnalysis, options = {}) {
  validateProcessBaseline(baseline);
  let current;
  try {
    current = normalizeProcessAnalysis(currentAnalysis);
  } catch (error) {
    if (error.code === 'PROCESS_ANALYSIS_INCOMPLETE') {
      return {
        schema: PROCESS_VARIANT_DRIFT_SCHEMA,
        status: 'NON_COMPARABLE',
        comparable: false,
        baselineRunId: baseline.baselineRunId,
        currentRunId: currentAnalysis?.runId ?? null,
        reasons: ['current:analysis_incomplete'],
        entries: [],
        summary: { entryCount: 0, newVariants: 0, absentVariants: 0, frequencyChanged: 0, shareShifted: 0 }
      };
    }
    throw error;
  }
  const currentRunId = resolveRunId(current, options.runId);
  current = analysisWithRunId(current, currentRunId);
  const drift = compareProcessVariantDrift(baseline.baselineRun.analysis, current, {
    stableShareThreshold: options.stableShareThreshold,
    maxDriftEntries: options.maxDriftEntries
  });
  return {
    ...drift,
    baselineRunId: baseline.baselineRunId,
    currentRunId
  };
}

export function appendProcessBaseline(baseline, analysis, options = {}) {
  validateProcessBaseline(baseline);
  if (baseline.runs.length >= MAX_BASELINE_RUNS) {
    fail('BASELINE_RUN_LIMIT_EXCEEDED', `A process baseline can contain at most ${MAX_BASELINE_RUNS} runs.`, {
      limit: MAX_BASELINE_RUNS,
      current: baseline.runs.length
    });
  }

  let normalized;
  try {
    normalized = normalizeProcessAnalysis(analysis);
  } catch (error) {
    fail(error.code === 'PROCESS_ANALYSIS_INCOMPLETE' ? 'PROCESS_ANALYSIS_INCOMPLETE' : 'BASELINE_SCHEMA_INVALID',
      `Cannot append process analysis: ${error.message}`, { causeCode: error.code });
  }
  const runId = resolveRunId(normalized, options.runId);
  if (baseline.runs.some((run) => run.runId === runId)) {
    fail('BASELINE_RUNS_INVALID', `Run ${runId} is already present in this baseline history.`);
  }
  normalized = analysisWithRunId(normalized, runId);

  const usedDriftEntries = driftEntryCount(baseline);
  const remainingEntries = MAX_DRIFT_ENTRIES - usedDriftEntries;
  const requestedLimit = options.maxDriftEntries ?? remainingEntries;
  if (!Number.isSafeInteger(requestedLimit) || requestedLimit < 0) {
    fail('DRIFT_LIMIT_EXCEEDED', 'maxDriftEntries must be a non-negative safe integer.');
  }
  const effectiveLimit = Math.min(requestedLimit, remainingEntries);
  const comparison = compareToProcessBaseline(baseline, normalized, {
    runId,
    stableShareThreshold: options.stableShareThreshold,
    maxDriftEntries: effectiveLimit
  });
  if (!comparison.comparable || comparison.status !== 'COMPARABLE') {
    fail('PROCESS_ANALYSIS_INCOMPLETE', 'Cannot append a run that is not comparable with the original baseline.', {
      reasons: comparison.reasons
    });
  }

  const next = cloneJson(baseline);
  next.runs.push(buildRunRecord(normalized, runId, { comparison }));
  validateProcessBaseline(next);
  return next;
}

export function buildProcessBaselineTimeline(baseline) {
  validateProcessBaseline(baseline);
  return {
    schema: 'witness-process-baseline-timeline.v1',
    baselineRunId: baseline.baselineRunId,
    runCount: baseline.runs.length,
    runs: baseline.runs.map((run) => ({
      runId: run.runId,
      observedAt: run.observedAt ?? null,
      baseline: run.baseline,
      totalCases: run.summary.totalCases,
      variantCount: run.summary.variantCount,
      driftEntryCount: run.comparison?.summary?.entryCount ?? 0,
      status: run.baseline ? 'BASELINE' : run.comparison.status
    }))
  };
}

export function serializeProcessBaseline(baseline) {
  validateProcessBaseline(baseline);
  const json = `${JSON.stringify(baseline, null, 2)}\n`;
  if (Buffer.byteLength(json, 'utf8') > MAX_BASELINE_BYTES) {
    fail('BASELINE_SIZE_LIMIT_EXCEEDED', `Serialized process baseline exceeds ${MAX_BASELINE_BYTES} bytes.`);
  }
  return json;
}

export function parseProcessBaseline(jsonText) {
  if (typeof jsonText !== 'string') fail('BASELINE_JSON_INVALID', 'Baseline content must be a string.');
  if (Buffer.byteLength(jsonText, 'utf8') > MAX_BASELINE_BYTES) {
    fail('BASELINE_SIZE_LIMIT_EXCEEDED', `Process baseline JSON exceeds ${MAX_BASELINE_BYTES} bytes.`);
  }
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (error) {
    fail('BASELINE_JSON_INVALID', `Process baseline JSON is malformed: ${error.message}`);
  }
  validateProcessBaseline(parsed);
  return parsed;
}

export async function saveProcessBaseline(filePath, baseline) {
  if (typeof filePath !== 'string' || filePath.trim().length === 0) fail('BASELINE_PATH_REQUIRED', 'A non-empty baseline file path is required.');
  const json = serializeProcessBaseline(baseline);
  const target = path.resolve(filePath);
  const temp = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await open(temp, 'wx', 0o600);
    await handle.writeFile(json, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await rename(temp, target);
    return { path: target, bytes: Buffer.byteLength(json, 'utf8'), runCount: baseline.runs.length };
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    await rm(temp, { force: true }).catch(() => {});
    fail('BASELINE_WRITE_FAILED', `Could not safely save process baseline: ${error.message}`);
  }
}

export async function loadProcessBaseline(filePath) {
  if (typeof filePath !== 'string' || filePath.trim().length === 0) fail('BASELINE_PATH_REQUIRED', 'A non-empty baseline file path is required.');
  let content;
  try {
    content = await readFile(path.resolve(filePath), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') fail('BASELINE_FILE_NOT_FOUND', `Process baseline file was not found: ${filePath}`);
    fail('BASELINE_READ_FAILED', `Could not read process baseline: ${error.message}`);
  }
  return parseProcessBaseline(content);
}
