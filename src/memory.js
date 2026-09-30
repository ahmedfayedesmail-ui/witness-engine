import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

function digest(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
}
function findingKey(f) { return `${f?.code || 'unknown'}|${f?.page || ''}|${f?.persona || ''}`; }

export async function updateBehaviorMemory(file, { result, stateModel, sentinel } = {}) {
  if (!file) return { enabled: false };
  const memoryPath = path.resolve(file);
  let memory;
  try { memory = JSON.parse(await fs.readFile(memoryPath, 'utf8')); } catch { memory = null; }
  if (!memory || memory.schema !== 'witness-memory.v1') {
    memory = { schema:'witness-memory.v1', createdAt:new Date().toISOString(), applicationOrigin:null, runs:[], knownFindings:{} };
  }
  const origin = (() => { try { return new URL(result?.authorization?.origin || result?.pages?.[0]?.url || '').origin; } catch { return null; } })();
  if (!memory.applicationOrigin) memory.applicationOrigin = origin;
  if (origin && memory.applicationOrigin && origin !== memory.applicationOrigin) throw new Error('Memory file is scoped to another application origin. Use a separate memory file.');

  const stateSignature = digest({states:stateModel?.states || [], transitions:stateModel?.transitions || []});
  const findingRows = (result?.findings || []).map(f => ({key:findingKey(f),code:f.code,severity:f.severity,firstSeenRun:result.runId,lastSeenRun:result.runId}));
  for (const f of findingRows) {
    const existing = memory.knownFindings[f.key];
    if (existing) existing.lastSeenRun=result.runId;
    else memory.knownFindings[f.key]=f;
  }
  memory.runs.push({
    runId:result.runId,
    createdAt:new Date().toISOString(),
    mode:result.mode,
    repositoryHead:result.repository?.git?.head || null,
    stateSignature,
    stateCount:stateModel?.summary?.states || 0,
    transitionCount:stateModel?.summary?.transitions || 0,
    findingCount:result?.summary?.confirmedFindings || 0,
    gateStatus:sentinel?.gate?.status || null,
    riskBand:sentinel?.risk?.riskBand || null,
    riskScore:sentinel?.risk?.riskScore || 0
  });
  memory.runs = memory.runs.slice(-100);
  await fs.mkdir(path.dirname(memoryPath), {recursive:true});
  await fs.writeFile(memoryPath, JSON.stringify(memory,null,2), {mode:0o600});
  return {
    enabled:true,
    file:memoryPath,
    runCount:memory.runs.length,
    knownFindingCount:Object.keys(memory.knownFindings).length,
    previousRun:memory.runs.length>1 ? memory.runs[memory.runs.length-2] : null,
    currentRun:memory.runs[memory.runs.length-1]
  };
}

export async function readBehaviorMemory(file) {
  const memory = JSON.parse(await fs.readFile(path.resolve(file), 'utf8'));
  if (memory?.schema !== 'witness-memory.v1') throw new Error('Unsupported WITNESS memory schema.');
  return memory;
}
