import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyFinding, classifyObservation, outcomeForReason, summarizeOutcomes, OUTCOME_CLASSES } from '../src/outcomes.js';
import { buildCapabilityProfile, checkCapability } from '../src/capabilities.js';
import { parseReadOnlyBackends } from '../src/operation-safety.js';

const API = 'https://api.example.test';
const backends = parseReadOnlyBackends({readOnlyBackends: [{adapter: 'postgrest-rpc', origin: API, functions: ['get_order'], tables: ['orders'], reason: 'reads'}]});
const cross = {mode: 'cross-origin', allowedOrigins: [API]};
const check = (api, when = {pathPattern: '/checkout'}) => ({id: 'c', when, browser: {successPattern: 'paid'}, api, state: {assertions: [{path: 'status', equals: 'paid'}]}});

test('observations: a contradiction says what the state showed; unavailable evidence is never a contradiction', () => {
  const contradiction = classifyObservation({verdict: 'CONTRADICTION', api: {operation: {table: 'orders'}}, state: {assertions: [{path: 'status', found: true, observed: 'pending', expected: {equals: 'paid'}, ok: false}]}});
  assert.equal(contradiction.class, 'confirmed-contradiction');
  assert.equal(contradiction.explanation, 'The page showed the declared claim, but the authorized read of table orders showed status was pending (expected paid).');
  assert.equal(classifyObservation({verdict: 'CONSISTENT'}).class, 'verified-consistent');
  const nul = classifyObservation({verdict: 'INCONCLUSIVE', inconclusiveReason: 'backend_argument_not_representable', inconclusiveDetail: 'read-only-argument-null', inconclusiveArgument: 'p_region'});
  assert.equal(nul.class, 'unsupported');
  assert.match(nul.explanation, /argument p_region is null.*without changing its meaning/);
  assert.ok(nul.needs);
  assert.equal(classifyObservation({verdict: 'INCONCLUSIVE', inconclusiveReason: 'api_auth_failure', api: {status: 401}}).class, 'unsupported');
  assert.equal(classifyObservation({verdict: 'INCONCLUSIVE', inconclusiveReason: 'api_read_refused'}).class, 'inconclusive');
  assert.equal(classifyObservation({verdict: 'INCONCLUSIVE', inconclusiveReason: 'observer_precondition_failed', error: 'env X missing'}).class, 'execution-failure');
  assert.equal(classifyObservation({verdict: 'INCONCLUSIVE', inconclusiveReason: 'observer_context_lost'}).class, 'execution-failure');
  // An unknown reason is inconclusive, never a stronger class.
  assert.equal(outcomeForReason('something_new').class, 'inconclusive');
});

test('findings: confidence keeps its meaning; WITNESS-prevented outcomes are inconclusive, not suppressed', () => {
  assert.equal(classifyFinding({code: 'CONTRADICTION-001', confidence: 'confirmed'}).class, 'confirmed-contradiction');
  assert.equal(classifyFinding({code: 'RUNTIME-001', confidence: 'confirmed'}).class, 'confirmed-defect');
  assert.equal(classifyFinding({code: 'RUNTIME-001', confidence: 'reproduced'}).class, 'reproduced-defect');
  assert.equal(classifyFinding({code: 'CONTRADICTION-002', confidence: 'observed', title: 'Changed'}).class, 'observed-anomaly');
  const prevented = classifyFinding({code: 'BUSINESS-TRUTH-001', confidence: 'inconclusive', adjudication: {reason: 'witness-intervention'}});
  assert.equal(prevented.class, 'inconclusive');
  assert.match(prevented.explanation, /WITNESS blocked/);
  const tally = summarizeOutcomes({findings: [{outcome: {class: 'confirmed-defect'}}, {outcome: {class: 'confirmed-defect'}}], observations: [{outcome: {class: 'unsupported'}}], unverifiedClaims: [{}]});
  assert.deepEqual(tally, {schema: 'witness-outcomes.v1', findings: {'confirmed-defect': 2}, businessTruth: {unsupported: 1}, unverifiedClaims: 1});
  for (const c of ['confirmed-contradiction', 'unsupported', 'execution-failure', 'inconclusive']) assert.ok(OUTCOME_CLASSES.includes(c));
});

test('capability profile: unsupported checks are known before the scan, with the argument and what is needed', () => {
  const nul = checkCapability(check({rpc: {backend: API, function: 'get_order', args: {p_order: 1, p_region: null}}, observation: cross}), {readOnlyBackends: backends});
  assert.equal(nul.status, 'unsupported');
  assert.equal(nul.reason, 'backend_argument_not_representable');
  assert.equal(nul.argument, 'p_region');
  assert.equal(nul.canConfirm, false);
  const undeclared = checkCapability(check({path: API + '/rest/v1/rpc/reset_cart', observation: cross}), {readOnlyBackends: backends});
  assert.equal(undeclared.reason, 'backend_operation_not_authorized');
  const ready = checkCapability(check({path: API + '/rest/v1/orders?id=eq.1', observation: cross}), {readOnlyBackends: backends});
  assert.equal(ready.status, 'ready');
  assert.equal(ready.assurance.readOnlyEnforcement.level, 'protocol-documented');
  assert.equal(ready.assurance.backendIdentity.level, 'owner-declared-unverified');
  // Same-origin reads depend on the target's answer (auth, availability), so they are conditional.
  assert.equal(checkCapability(check({path: '/api/order/1'}), {}).status, 'conditional');
  // No pathPattern: it can run, but it can never confirm.
  const unbounded = checkCapability(check({path: '/api/order/1'}, {}), {});
  assert.equal(unbounded.canConfirm, false);
  assert.equal(unbounded.reason, 'check_scope_unbounded');
  // A missing header variable is named, its value never appears.
  const env = checkCapability(check({path: '/api/order/1', observation: {headersFromEnv: {authorization: 'WITNESS_TEST_TOKEN_NOT_SET'}}}), {env: {}});
  assert.equal(env.status, 'unsupported');
  assert.deepEqual(env.missingEnv, ['WITNESS_TEST_TOKEN_NOT_SET']);
});

test('capability profile: strategy follows what can be confirmed; nothing is substituted', () => {
  const none = buildCapabilityProfile({});
  assert.equal(none.strategy, 'ui-and-network-only');
  assert.ok(none.conclusions.cannotConfirm.some(c => /any business outcome/.test(c)));
  assert.equal(none.sources.readOnlyBackends.available, false);
  const onlyUnsupported = buildCapabilityProfile({businessTruth: [check({rpc: {backend: API, function: 'get_order', args: {p: null}}, observation: cross})], readOnlyBackends: backends});
  assert.equal(onlyUnsupported.strategy, 'ui-and-network-only');
  const verified = buildCapabilityProfile({businessTruth: [check({path: API + '/rest/v1/orders?id=eq.1', observation: cross})], readOnlyBackends: backends, guardLimitations: ['x']});
  assert.equal(verified.strategy, 'state-verified');
  assert.equal(verified.sources.readOnlyBackends.adapters[0].assurance.backendIdentity.level, 'owner-declared-unverified');
  assert.ok(verified.blindSpots.includes('x'));
  assert.ok(verified.blindSpots.some(b => /GET requests are not blocked/.test(b)));
});
