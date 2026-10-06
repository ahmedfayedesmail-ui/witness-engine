import crypto from 'node:crypto';
import { buildRegressionSnapshot } from './regression-memory.js';
import { verifyRealWorldExecutionRecord } from './real-world-corpus.js';

export const REAL_WORLD_REPEATABILITY_SCHEMA = 'witness-real-world-repeatability.v1';

const STATUS = new Set(['REPEATABLE','REPEATABLE_WITH_BOUNDED_VARIANCE','NON_REPEATABLE','INCONCLUSIVE']);
const SEVERITY_RANK = new Map([['low',0],['medium',1],['high',2],['critical',3]]);
const METRICS = ['pagesObserved','routesObserved','statesObserved','actionsInventoried','safeActionsExecuted','confirmedFindings','blockedCount'];

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}
function sha256(value) { return crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex'); }
function requiredRecord(record, name) {
  if (!record || record.schema !== 'witness-real-world-execution.v1' || record.version !== 1) throw new Error(name + ' must be a witness-real-world-execution.v1 record.');
  if (!verifyRealWorldExecutionRecord(record)) throw new Error(name + ' execution record fingerprint verification failed.');
  return record;
}
function requiredResult(result, name) {
  if (!result || typeof result !== 'object' || !result.runId) throw new Error(name + ' result with runId is required.');
  return result;
}
function normalizeControls(controls = {}) {
  const maxPages = Number(controls.maxPages);
  const maxActionsPerPage = Number(controls.maxActionsPerPage);
  const personas = Array.isArray(controls.personas) ? [...new Set(controls.personas.map(String).map((value) => value.trim()).filter(Boolean))].sort() : [];
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 1000) throw new Error('executionControls.maxPages must be an integer between 1 and 1000.');
  if (!Number.isInteger(maxActionsPerPage) || maxActionsPerPage < 0 || maxActionsPerPage > 100) throw new Error('executionControls.maxActionsPerPage must be an integer between 0 and 100.');
  if (!personas.length) throw new Error('executionControls.personas must contain at least one persona.');
  return Object.freeze({maxPages,maxActionsPerPage,personas});
}
function findingKey(finding) {
  return [String(finding.code || 'unknown'),String(finding.severity || 'unknown'),String(finding.page || ''),String(finding.persona || '')].join('|');
}
function findingMap(result, minSeverity) {
  const rank = SEVERITY_RANK.get(minSeverity);
  if (rank == null) throw new Error('Unsupported stable finding severity: ' + minSeverity + '.');
  return new Map(buildRegressionSnapshot(result).findings.filter((finding) => (SEVERITY_RANK.get(String(finding.severity)) ?? -1) >= rank).map((finding) => [findingKey(finding), finding]));
}
function allFindingMap(result) { return new Map(buildRegressionSnapshot(result).findings.map((finding) => [findingKey(finding), finding])); }
function sortedKeys(map) { return [...map.keys()].sort(); }
function metricVariance(left, right) {
  return Object.fromEntries(METRICS.map((metric) => {
    const baseline = Number(left.execution.summary?.[metric] ?? 0);
    const repeat = Number(right.execution.summary?.[metric] ?? 0);
    const delta = repeat - baseline;
    return [metric,{baseline,repeat,delta,absoluteDelta:Math.abs(delta),relativeDelta:baseline === 0 ? (repeat === 0 ? 0 : null) : delta / baseline}];
  }));
}

export function buildRealWorldRepeatabilityAssessment({baselineRecord,repeatRecord,baselineResult,repeatResult,executionControls,stableFindingSeverity='high'}={}) {
  const baseline = requiredRecord(baselineRecord,'baselineRecord');
  const repeat = requiredRecord(repeatRecord,'repeatRecord');
  requiredResult(baselineResult,'baseline');
  requiredResult(repeatResult,'repeat');
  if (baseline.execution.runId !== String(baselineResult.runId)) throw new Error('baseline result runId does not match baseline execution record.');
  if (repeat.execution.runId !== String(repeatResult.runId)) throw new Error('repeat result runId does not match repeat execution record.');

  const controls = normalizeControls(executionControls);
  const binding = {
    applicationFingerprint: baseline.application.fingerprint === repeat.application.fingerprint,
    authorizationFingerprint: baseline.authorization.fingerprint === repeat.authorization.fingerprint,
    targetOrigin: baseline.application.targetOrigin === repeat.application.targetOrigin,
    criticalWorkflowId: baseline.criticalWorkflow.workflowId === repeat.criticalWorkflow.workflowId,
    repositoryHead: baseline.execution.repositoryHead === repeat.execution.repositoryHead,
    executionControls: JSON.stringify(controls) === JSON.stringify(normalizeControls(executionControls))
  };

  const baselineStable = findingMap(baselineResult,stableFindingSeverity);
  const repeatStable = findingMap(repeatResult,stableFindingSeverity);
  const baselineStableKeys = sortedKeys(baselineStable);
  const repeatStableKeys = sortedKeys(repeatStable);
  const stableSetEqual = baselineStableKeys.length === repeatStableKeys.length && baselineStableKeys.every((key,index)=>key===repeatStableKeys[index]);

  const baselineAll = allFindingMap(baselineResult);
  const repeatAll = allFindingMap(repeatResult);
  const allFindingSetEqual = baselineAll.size === repeatAll.size && sortedKeys(baselineAll).every((key)=>repeatAll.has(key));

  const missingStableFindings = baselineStableKeys.filter((key)=>!repeatStable.has(key));
  const addedStableFindings = repeatStableKeys.filter((key)=>!baselineStable.has(key));
  const blockedClear = Number(baseline.execution.summary?.blockedCount ?? 0) === 0 && Number(repeat.execution.summary?.blockedCount ?? 0) === 0;
  const exactMetrics = METRICS.every((metric)=>Number(baseline.execution.summary?.[metric] ?? 0)===Number(repeat.execution.summary?.[metric] ?? 0));
  const allBindingsPass = Object.values(binding).every(Boolean);

  let status='INCONCLUSIVE';
  if (allBindingsPass && blockedClear && stableSetEqual) status=exactMetrics && allFindingSetEqual ? 'REPEATABLE' : 'REPEATABLE_WITH_BOUNDED_VARIANCE';
  else if (allBindingsPass && !stableSetEqual) status='NON_REPEATABLE';

  const assessment={
    schema:REAL_WORLD_REPEATABILITY_SCHEMA,
    version:1,
    baselineRunId:baseline.execution.runId,
    repeatRunId:repeat.execution.runId,
    application:{applicationId:baseline.application.applicationId,applicationFingerprint:baseline.application.fingerprint,targetOrigin:baseline.application.targetOrigin},
    authorizationFingerprint:baseline.authorization.fingerprint,
    criticalWorkflowId:baseline.criticalWorkflow.workflowId,
    repositoryHead:baseline.execution.repositoryHead,
    executionControls:controls,
    policy:{stableFindingSeverity,stableFindingIdentity:'witness-regression-memory.v1:code|severity|page|persona',lowerSeverityFindingsMayVary:true,discoveryMetricsAreDescriptive:true,customerValueClaimed:false},
    invariants:{binding,controlsDeclared:true,blockedClear,stableFindingSetEqual:stableSetEqual,exactMetrics,allFindingSetEqual},
    findings:{stableFindingBaseline:baselineStableKeys,stableFindingRepeat:repeatStableKeys,missingStableFindings,addedStableFindings,lowerSeverityVariance:{baselineOnly:sortedKeys(baselineAll).filter((key)=>!repeatAll.has(key)),repeatOnly:sortedKeys(repeatAll).filter((key)=>!baselineAll.has(key))}},
    variance:{metrics:metricVariance(baseline,repeat),classification:exactMetrics && allFindingSetEqual ? 'NONE' : 'BOUNDED_EXPLORATION_VARIANCE'},
    status
  };
  return Object.freeze({...assessment,fingerprint:sha256(assessment)});
}

export function verifyRealWorldRepeatabilityAssessment(assessment) {
  if (!assessment || assessment.schema!==REAL_WORLD_REPEATABILITY_SCHEMA || assessment.version!==1 || !STATUS.has(assessment.status) || !assessment.fingerprint) return false;
  try { const unsigned={...assessment}; delete unsigned.fingerprint; return sha256(unsigned)===assessment.fingerprint; } catch { return false; }
}
