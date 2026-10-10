import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { evaluateReleaseGate } from './release-gate.js';
import { sanitizeEvidencePayload } from './evidence-sanitizer.js';
import { behaviorDigest, buildBehaviorTimelineFromScan } from './deep-behavioral.js';
import {
  buildRegressionSnapshot,
  compareRegressionRuns,
  appendRegressionRun,
  createInitialRegressionMemory,
  normalizeCriticalWorkflows,
  buildRegressionTimeline
} from './regression-memory.js';

function digest(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
}
function findingKey(f) { return `${f?.code || 'unknown'}|${f?.page || ''}|${f?.persona || ''}`; }

async function readMemory(memoryPath) {
  try {
    return JSON.parse(await fs.readFile(memoryPath, 'utf8'));
  } catch {
    return null;
  }
}

export async function compareBehaviorMemory(file, { result, criticalWorkflows = null } = {}) {
  if (!file) return { enabled: false, comparable: false };
  const memoryPath = path.resolve(file);
  const loaded = await readMemory(memoryPath);
  const memory = loaded && loaded.schema === 'witness-memory.v1'
    ? loaded
    : createInitialRegressionMemory({ criticalWorkflows: criticalWorkflows || [] });

  if (!Array.isArray(memory.regressionRuns)) {
    memory.regressionRuns = [];
  }

  const previous = memory.regressionRuns[memory.regressionRuns.length - 1]?.snapshot || null;
  const snapshot = buildRegressionSnapshot(result);
  const configuredWorkflows = criticalWorkflows === null
    ? normalizeCriticalWorkflows(memory.criticalWorkflows || [])
    : normalizeCriticalWorkflows(criticalWorkflows);

  const regression = previous
    ? compareRegressionRuns(previous, snapshot, { criticalWorkflows: configuredWorkflows })
    : {
        schema: 'witness-regression-diff.v1',
        comparable: false,
        status: 'PASS',
        reason: 'no previous run in regression memory',
        previousRunId: null,
        currentRunId: snapshot.runId,
        authorizationRegressions: [],
        criticalWorkflowRegressions: [],
        behaviorDrifts: [],
        newFindings: [],
        resolvedFindings: [],
        summary: {
          authorizationRegressions: 0,
          criticalWorkflowRegressions: 0,
          behaviorDrifts: 0,
          newFindings: 0,
          resolvedFindings: 0
        }
      };

  return {
    enabled: true,
    file: memoryPath,
    previousRunId: previous?.runId || null,
    currentRunId: snapshot.runId || null,
    criticalWorkflows: configuredWorkflows,
    snapshot,
    regression
  };
}

export async function updateBehaviorMemory(file, { result, stateModel, sentinel, criticalWorkflows = null } = {}) {
  if (!file) return { enabled: false };

  const comparison = await compareBehaviorMemory(file, { result, criticalWorkflows });
  const memoryPath = comparison.file;
  const memory = (await readMemory(memoryPath)) || {
    schema:'witness-memory.v1',
    createdAt:new Date().toISOString(),
    applicationOrigin:null,
    runs:[],
    knownFindings:{}
  };

  if (memory.schema !== 'witness-memory.v1') {
    throw new Error('Memory file must use the witness-memory.v1 schema.');
  }

  memory.criticalWorkflows = comparison.criticalWorkflows;
  memory.regressionRuns = Array.isArray(memory.regressionRuns)
    ? memory.regressionRuns.filter((run) => run?.snapshot?.schema === 'witness-regression-memory.v1')
    : [];

  const origin = comparison.snapshot.applicationOrigin || null;
  if (!memory.applicationOrigin) memory.applicationOrigin = origin;
  if (origin && memory.applicationOrigin && origin !== memory.applicationOrigin) {
    throw new Error('Memory file is scoped to another application origin. Use a separate memory file.');
  }

  result.regressionMemory = comparison.regression;
  if (result.sentinel) {
    result.sentinel.gate = evaluateReleaseGate(result);
    result.sentinel.regressionMemory = comparison.regression;
    result.sentinel.behaviorMemory = {
      ...(result.sentinel.behaviorMemory || {}),
      regressionStatus: comparison.regression.status,
      previousRunId: comparison.regression.previousRunId || null
    };
  }

  const stateSignature = digest({states:stateModel?.states || [], transitions:stateModel?.transitions || []});
  const findingRows = (result?.findings || []).map(f => ({
    key:findingKey(f),
    code:f.code,
    severity:f.severity,
    firstSeenRun:result.runId,
    lastSeenRun:result.runId
  }));
  for (const f of findingRows) {
    const existing = memory.knownFindings[f.key];
    if (existing) existing.lastSeenRun=result.runId;
    else memory.knownFindings[f.key]=f;
  }

  const behaviorFingerprint = result.deepBehavioral?.behaviorDigest
    || behaviorDigest(buildBehaviorTimelineFromScan(result));

  const runRecord = {
    runId:result.runId,
    createdAt:new Date().toISOString(),
    mode:result.mode,
    repositoryHead:result.repository?.git?.head || null,
    behaviorDigest:behaviorFingerprint,
    stateSignature,
    stateCount:stateModel?.summary?.states || 0,
    transitionCount:stateModel?.summary?.transitions || 0,
    findingCount:result?.summary?.confirmedFindings || 0,
    gateStatus:sentinel?.gate?.status || null,
    riskBand:sentinel?.risk?.riskBand || null,
    riskScore:sentinel?.risk?.riskScore || 0
  };

  const persisted = appendRegressionRun(memory, comparison.snapshot, comparison.regression);
  memory.applicationOrigin = persisted.applicationOrigin;
  memory.criticalWorkflows = persisted.criticalWorkflows;
  memory.regressionRuns = persisted.regressionRuns;

  memory.runs.push(runRecord);
  memory.runs = memory.runs.slice(-100);

  await fs.mkdir(path.dirname(memoryPath), {recursive:true});
  await fs.writeFile(memoryPath, JSON.stringify(sanitizeEvidencePayload('behavior-memory', memory),null,2), {mode:0o600});

  return {
    enabled:true,
    file:memoryPath,
    runCount:memory.runs.length,
    regressionRunCount:memory.regressionRuns.length,
    knownFindingCount:Object.keys(memory.knownFindings).length,
    previousRun:memory.runs.length>1 ? memory.runs[memory.runs.length-2] : null,
    currentRun:memory.runs[memory.runs.length-1],
    regression:comparison.regression,
    criticalWorkflows:memory.criticalWorkflows,
    timeline:buildRegressionTimeline(memory)
  };
}

export async function readBehaviorMemory(file) {
  const memory = JSON.parse(await fs.readFile(path.resolve(file), 'utf8'));
  if (memory?.schema !== 'witness-memory.v1') throw new Error('Unsupported WITNESS memory schema.');
  return memory;
}
