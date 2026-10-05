import crypto from 'node:crypto';

export const VALUE_PROOF_SCHEMA = 'witness-value-proof.v1';

function assertFiniteNonNegative(value, name) {
  if (!Number.isFinite(value) || value < 0) throw new Error(name + ' must be a non-negative finite number.');
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}

function digest(value) {
  return crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

export function buildValueProof({result, baselineResult=null, customerOutcome, monthlyPriceUsd}) {
  if (!result || result.schema !== 'witness-scan.v5') throw new Error('value proof requires a witness-scan.v5 result.');
  if (!customerOutcome || typeof customerOutcome !== 'object') throw new Error('value proof requires customer outcome inputs.');
  assertFiniteNonNegative(Number(monthlyPriceUsd), 'monthlyPriceUsd');
  if (baselineResult && baselineResult.schema !== 'witness-scan.v5') throw new Error('baselineResult must be witness-scan.v5.');

  const baselineMinutes = Number(customerOutcome.baselineInvestigationMinutes);
  const witnessMinutes = Number(customerOutcome.witnessInvestigationMinutes);
  assertFiniteNonNegative(baselineMinutes, 'baselineInvestigationMinutes');
  assertFiniteNonNegative(witnessMinutes, 'witnessInvestigationMinutes');
  const engineeringHourlyRateUsd = Number(customerOutcome.engineeringHourlyRateUsd ?? 0);
  const avoidedIncidentCostUsd = Number(customerOutcome.avoidedIncidentCostUsd ?? 0);
  assertFiniteNonNegative(engineeringHourlyRateUsd, 'engineeringHourlyRateUsd');
  assertFiniteNonNegative(avoidedIncidentCostUsd, 'avoidedIncidentCostUsd');

  const price = Number(monthlyPriceUsd);
  const hoursSaved = Math.max(0, (baselineMinutes - witnessMinutes) / 60);
  const investigationValueUsd = hoursSaved * engineeringHourlyRateUsd;
  const measurableValueUsd = investigationValueUsd + avoidedIncidentCostUsd;
  const monthlyNetValueUsd = measurableValueUsd - price;
  const breakEvenCases = measurableValueUsd > 0 ? Number((price / measurableValueUsd).toFixed(3)) : null;
  const roiMultiple = price > 0 ? Number((measurableValueUsd / price).toFixed(3)) : null;

  const evidence = {
    runId: result.runId ?? null,
    repositoryHead: result.repository?.head ?? result.repositoryHead ?? null,
    confirmedFindings: Number(result.summary?.confirmedFindings ?? 0),
    high: Number(result.summary?.high ?? 0),
    medium: Number(result.summary?.medium ?? 0),
    low: Number(result.summary?.low ?? 0),
    pagesVisited: Number(result.summary?.pagesVisited ?? 0),
    actionsInventoried: Number(result.summary?.actionsInventoried ?? 0),
    safeActionsExecuted: Number(result.summary?.safeActionsExecuted ?? 0),
    businessTruthChecks: Number(result.summary?.businessTruthChecks ?? 0),
    businessTruthContradictions: Number(result.summary?.businessTruthContradictions ?? 0),
    baselineProvided: Boolean(baselineResult)
  };

  const proof = {
    schema: VALUE_PROOF_SCHEMA,
    status: customerOutcome.customerConfirmed === true ? 'CUSTOMER_CONFIRMED' : 'READY_FOR_CUSTOMER_REVIEW',
    evidence,
    outcome: {
      attestationStatus: customerOutcome.customerConfirmed === true ? 'customer-confirmed' : 'customer-input',
      outcomeType: String(customerOutcome.outcomeType || 'engineering-investigation'),
      problemReference: String(customerOutcome.problemReference || 'unspecified'),
      baselineInvestigationMinutes: baselineMinutes,
      witnessInvestigationMinutes: witnessMinutes,
      engineeringHourlyRateUsd,
      avoidedIncidentCostUsd
    },
    economics: {
      monthlyPriceUsd: price,
      hoursSaved: Number(hoursSaved.toFixed(3)),
      investigationValueUsd: Number(investigationValueUsd.toFixed(2)),
      avoidedIncidentCostUsd: Number(avoidedIncidentCostUsd.toFixed(2)),
      measurableValueUsd: Number(measurableValueUsd.toFixed(2)),
      monthlyNetValueUsd: Number(monthlyNetValueUsd.toFixed(2)),
      breakEvenCases,
      roiMultiple
    },
    evidenceBoundary: 'Run observations are evidence-backed; customer outcome and economic inputs are explicitly labeled customer-supplied unless independently verified.',
    reproducibility: {
      baselineRunId: baselineResult?.runId ?? null,
      currentRunDigest: digest(result),
      baselineRunDigest: baselineResult ? digest(baselineResult) : null
    }
  };
  proof.fingerprint = digest({...proof, fingerprint: undefined});
  return proof;
}

export function verifyValueProofShape(proof) {
  if (!proof || proof.schema !== VALUE_PROOF_SCHEMA) return false;
  if (!['READY_FOR_CUSTOMER_REVIEW','CUSTOMER_CONFIRMED'].includes(proof.status)) return false;
  if (!proof.evidence || !proof.outcome || !proof.economics || !proof.evidenceBoundary || !proof.fingerprint) return false;
  return digest({...proof, fingerprint: undefined}) === proof.fingerprint;
}
