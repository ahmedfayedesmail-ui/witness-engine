import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChangeImpact } from '../src/change-impact.js';
import { buildPersonaSimulationPlan } from '../src/persona-simulation.js';
import { evaluateReleaseGate } from '../src/release-gate.js';

test('change impact recommends affected personas from risky files', () => {
  const impact=buildChangeImpact({
    changedFiles:['src/checkout/payment.js','src/admin/role.js'],
    repository:{routes:['/checkout','/admin'],states:[]}
  });
  assert.equal(impact.riskBand,'high');
  assert.ok(impact.recommendedPersonas.includes('customer'));
  assert.ok(impact.recommendedPersonas.includes('admin'));
});

test('persona simulation stays deterministic and safe', () => {
  const plan=buildPersonaSimulationPlan({repository:{roles:['customer','seller','admin'],states:['pending']}});
  assert.equal(plan.aiStatus,'deterministic-planner');
  assert.ok(plan.plan.every(item=>item.safety==='safe'));
});

test('release gate fails on confirmed logic contradiction even without high severity', () => {
  const result={findings:[{code:'TRUTH-002',severity:'medium',confidence:'confirmed'}],summary:{blocked:[]},coverage:{routeCoverage:1}};
  const gate=evaluateReleaseGate(result);
  assert.equal(gate.status,'FAIL');
});
