import crypto from 'node:crypto';

export const VALUE_PROOF_SCHEMA = 'witness-value-proof.v1';

function assertFiniteNonNegative(value, name) {
  if (!Number.isFinite(value) || value < 0) throw new Error(name + ' must be a non-negative finite number.');
}

const CONFIRMATION_METHODS = new Set([
  'email',
  'signed-attestation',
  'meeting-notes',
  'ticket',
  'portal',
  'other'
]);

function assertCustomerConfirmation(confirmation) {
  if (!confirmation || typeof confirmation !== 'object' || Array.isArray(confirmation)) {
    throw new Error('customer-confirmed value proof requires structured customer confirmation.');
  }
  const confirmedBy = String(confirmation.confirmedBy || '').trim();
  const confirmationReference = String(confirmation.confirmationReference || '').trim();
  const confirmedAt = String(confirmation.confirmedAt || '').trim();
  const method = String(confirmation.method || '').trim();
  if (!confirmedBy) throw new Error('customer confirmation requires confirmedBy.');
  if (!confirmationReference) throw new Error('customer confirmation requires confirmationReference.');
  if (!confirmedAt || Number.isNaN(Date.parse(confirmedAt))) {
    throw new Error('customer confirmation requires a valid confirmedAt timestamp.');
  }
  if (!CONFIRMATION_METHODS.has(method)) {
    throw new Error('customer confirmation method is unsupported.');
  }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}

function digest(value) {
  return crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

const SHA256_HEX = /^[a-f0-9]{64}$/;

// The bundle a run was read from, named by the digests of its evidence chain and of its result.json.
function bundleDigests(bundle, name) {
  if (bundle === null || bundle === undefined) return null;
  if (!SHA256_HEX.test(String(bundle.evidenceSha256)) || !SHA256_HEX.test(String(bundle.resultSha256))) {
    throw new Error(name + ' must name evidenceSha256 and resultSha256 as SHA-256 hex digests.');
  }
  return {evidenceSha256: bundle.evidenceSha256, resultSha256: bundle.resultSha256};
}

export function buildValueProof({result, baselineResult=null, customerOutcome, monthlyPriceUsd, bundle=null, baselineBundle=null}) {
  if (!result || result.schema !== 'witness-scan.v5') throw new Error('value proof requires a witness-scan.v5 result.');
  if (baselineBundle && !baselineResult) throw new Error('baselineBundle requires baselineResult.');
  if (!customerOutcome || typeof customerOutcome !== 'object') throw new Error('value proof requires customer outcome inputs.');
  assertFiniteNonNegative(Number(monthlyPriceUsd), 'monthlyPriceUsd');
  if (baselineResult && baselineResult.schema !== 'witness-scan.v5') throw new Error('baselineResult must be witness-scan.v5.');

  const customerConfirmed = customerOutcome.customerConfirmed === true;
  if (customerConfirmed) {
    assertCustomerConfirmation(customerOutcome.confirmation);
  } else if (customerOutcome.confirmation != null) {
    throw new Error('customer confirmation may only be supplied when customerConfirmed is true.');
  }

  const baselineMinutes = Number(customerOutcome.baselineInvestigationMinutes);
  const witnessMinutes = Number(customerOutcome.witnessInvestigationMinutes);
  assertFiniteNonNegative(baselineMinutes, 'baselineInvestigationMinutes');
  assertFiniteNonNegative(witnessMinutes, 'witnessInvestigationMinutes');

  const hourlyRateProvided = customerOutcome.engineeringHourlyRateUsd != null;
  const avoidedIncidentCostProvided = customerOutcome.avoidedIncidentCostUsd != null;
  const engineeringHourlyRateUsd = hourlyRateProvided ? Number(customerOutcome.engineeringHourlyRateUsd) : null;
  const avoidedIncidentCostUsd = avoidedIncidentCostProvided ? Number(customerOutcome.avoidedIncidentCostUsd) : null;
  if (hourlyRateProvided) assertFiniteNonNegative(engineeringHourlyRateUsd, 'engineeringHourlyRateUsd');
  if (avoidedIncidentCostProvided) assertFiniteNonNegative(avoidedIncidentCostUsd, 'avoidedIncidentCostUsd');

  const price = Number(monthlyPriceUsd);
  const hoursSaved = Math.max(0, (baselineMinutes - witnessMinutes) / 60);
  const investigationValueUsd = hourlyRateProvided ? Number((hoursSaved * engineeringHourlyRateUsd).toFixed(2)) : null;
  const measurableValueUsd = hourlyRateProvided || avoidedIncidentCostProvided
    ? Number(((investigationValueUsd ?? 0) + (avoidedIncidentCostUsd ?? 0)).toFixed(2))
    : null;
  const economicsStatus = hourlyRateProvided && avoidedIncidentCostProvided
    ? 'MEASURED'
    : hourlyRateProvided || avoidedIncidentCostProvided
      ? 'PARTIAL_CUSTOMER_INPUT'
      : 'UNKNOWN';
  const monthlyNetValueUsd = economicsStatus === 'MEASURED' ? Number((measurableValueUsd - price).toFixed(2)) : null;
  const breakEvenCases = economicsStatus === 'MEASURED' && measurableValueUsd > 0
    ? Number((price / measurableValueUsd).toFixed(3))
    : null;
  const roiMultiple = economicsStatus === 'MEASURED' && price > 0
    ? Number((measurableValueUsd / price).toFixed(3))
    : null;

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
    baselineProvided: Boolean(baselineResult),
    bundle: bundleDigests(bundle, 'bundle')
  };

  const proof = {
    schema: VALUE_PROOF_SCHEMA,
    status: customerConfirmed ? 'CUSTOMER_CONFIRMED' : 'READY_FOR_CUSTOMER_REVIEW',
    evidence,
    outcome: {
      attestationStatus: customerConfirmed ? 'customer-confirmed' : 'customer-input',
      confirmation: customerConfirmed ? {...customerOutcome.confirmation} : null,
      outcomeType: String(customerOutcome.outcomeType || 'engineering-investigation'),
      problemReference: String(customerOutcome.problemReference || 'unspecified'),
      baselineInvestigationMinutes: baselineMinutes,
      witnessInvestigationMinutes: witnessMinutes,
      engineeringHourlyRateUsd,
      avoidedIncidentCostUsd
    },
    economics: {
      economicsStatus,
      monthlyPriceUsd: price,
      hoursSaved: Number(hoursSaved.toFixed(3)),
      investigationValueUsd,
      avoidedIncidentCostUsd,
      measurableValueUsd,
      monthlyNetValueUsd,
      breakEvenCases,
      roiMultiple
    },
    evidenceBoundary: 'Run observations are evidence-backed; customer outcome and economic inputs are explicitly labeled customer-supplied unless independently verified. Unknown or partial economics never become ROI or net-value claims.',
    reproducibility: {
      baselineRunId: baselineResult?.runId ?? null,
      currentRunDigest: digest(result),
      baselineRunDigest: baselineResult ? digest(baselineResult) : null,
      baselineBundle: bundleDigests(baselineBundle, 'baselineBundle')
    }
  };
  proof.fingerprint = digest({...proof, fingerprint: undefined});
  return proof;
}

export function verifyValueProofShape(proof) {
  if (!proof || proof.schema !== VALUE_PROOF_SCHEMA) return false;
  if (!['READY_FOR_CUSTOMER_REVIEW','CUSTOMER_CONFIRMED'].includes(proof.status)) return false;
  if (!proof.evidence || !proof.outcome || !proof.economics || !proof.evidenceBoundary || !proof.fingerprint) return false;

  if (proof.status === 'CUSTOMER_CONFIRMED') {
    if (proof.outcome.attestationStatus !== 'customer-confirmed') return false;
    try {
      assertCustomerConfirmation(proof.outcome.confirmation);
    } catch {
      return false;
    }
  } else {
    if (proof.outcome.attestationStatus !== 'customer-input') return false;
    if (proof.outcome.confirmation != null) return false;
  }

  try {
    return digest({...proof, fingerprint: undefined}) === proof.fingerprint;
  } catch {
    return false;
  }
}
