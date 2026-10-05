import test from 'node:test';
import assert from 'node:assert/strict';
import {buildValueProof, verifyValueProofShape, VALUE_PROOF_SCHEMA} from '../src/value-proof.js';

function scanResult() {
  return {schema:'witness-scan.v5', runId:'run-value-001', repository:{head:'abc123'}, summary:{pagesVisited:20, actionsInventoried:50, safeActionsExecuted:18, confirmedFindings:2, high:0, medium:1, low:1, businessTruthChecks:3, businessTruthContradictions:0}};
}

test('value proof derives economics only from explicit customer inputs', () => {
  const proof=buildValueProof({result:scanResult(), customerOutcome:{customerConfirmed:true, outcomeType:'regression-investigation', problemReference:'INC-42', baselineInvestigationMinutes:180, witnessInvestigationMinutes:45, engineeringHourlyRateUsd:100, avoidedIncidentCostUsd:2000}, monthlyPriceUsd:499});
  assert.equal(proof.schema, VALUE_PROOF_SCHEMA);
  assert.equal(proof.status, 'CUSTOMER_CONFIRMED');
  assert.equal(proof.economics.hoursSaved, 2.25);
  assert.equal(proof.economics.investigationValueUsd, 225);
  assert.equal(proof.economics.measurableValueUsd, 2225);
  assert.equal(proof.economics.monthlyNetValueUsd, 1726);
  assert.equal(verifyValueProofShape(proof), true);
});

test('value proof never invents outcome values from scan findings', () => {
  const proof=buildValueProof({result:scanResult(), customerOutcome:{outcomeType:'engineering-investigation', problemReference:'POV-1', baselineInvestigationMinutes:60, witnessInvestigationMinutes:60}, monthlyPriceUsd:499});
  assert.equal(proof.evidence.confirmedFindings,2);
  assert.equal(proof.economics.investigationValueUsd,0);
  assert.equal(proof.economics.avoidedIncidentCostUsd,0);
  assert.equal(proof.economics.measurableValueUsd,0);
  assert.equal(proof.status,'READY_FOR_CUSTOMER_REVIEW');
  assert.match(proof.evidenceBoundary,/customer-supplied/);
});

test('value proof rejects invalid inputs', () => {
  assert.throws(() => buildValueProof({result:{schema:'wrong'}, customerOutcome:{baselineInvestigationMinutes:10,witnessInvestigationMinutes:5}, monthlyPriceUsd:499}), /witness-scan.v5/);
  assert.throws(() => buildValueProof({result:scanResult(), customerOutcome:{baselineInvestigationMinutes:-1,witnessInvestigationMinutes:5}, monthlyPriceUsd:499}), /baselineInvestigationMinutes/);
});
