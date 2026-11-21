// Held-out scenarios: application shapes the engine was not developed against. Ground truth (truth) is
// derived from each fixture's own backend state; expected verdicts (expect) were written into this file
// before it was first run against any WITNESS source tree, and are not to be edited to make a run pass.
// Synthetic and self-authored: the oracle is separate from WITNESS's logic, not independent of its author.
import { page, send, isWrite, findings, isConfirmed, limitationReasons } from './cross-app-scenarios.mjs';

const btConfirmed = (result) => findings(result, 'BUSINESS-TRUTH-001').filter(isConfirmed).length;
const observations = (result, id) => (result.businessTruth || []).filter(o => o.checkId === id);
const truthCheck = (id, pathPattern, successPattern, api, assertions, extra = {}) => ({
  id, when: {pathPattern, ...(extra.actionTextPattern ? {actionTextPattern: extra.actionTextPattern} : {})}, browser: {successPattern},
  api: {method: 'GET', expectStatus: 200, ...api}, state: {assertions}, verification: {pollAttempts: extra.pollAttempts || 1, pollIntervalMs: extra.pollIntervalMs || 50}
});

export const HELD_OUT = [
  {
    id: 'H1-server-rendered-claim',
    shape: 'Server-rendered order page states "Order #7 confirmed" on load; the order API says it was cancelled',
    path: '/orders/7',
    state: () => ({order: {id: 7, status: 'cancelled'}}),
    page: () => page('Order 7', '<h1>Order #7 confirmed</h1><p>Thank you for your purchase.</p>'),
    app: (req, res, s) => { if (req.url === '/api/orders/7') { send(res, 200, s.order); return true; } return false; },
    scan: () => ({businessTruth: {schema: 'witness-business-truth.v1', checks: [truthCheck('order-7-confirmed', '^/orders/7$', 'confirmed', {path: '/api/orders/7'}, [{path: 'status', equals: 'confirmed'}])]}}),
    truth: (s) => [{checkId: 'order-7-confirmed', defect: s.order.status !== 'confirmed', observable: true}],
    metrics: (result) => ({btConfirmed: btConfirmed(result), explanation: findings(result, 'BUSINESS-TRUTH-001')[0]?.outcome?.explanation || null}),
    expect: (m) => [['the contradiction on a server-rendered page is confirmed', m.btConfirmed >= 1], ['the finding explains it in terms of the observed state', /cancelled/.test(String(m.explanation))]]
  },
  {
    id: 'H2-eventual-consistency',
    shape: 'SPA shows "Order placed successfully" immediately; order A reaches "placed" shortly after, order B never does',
    path: '/checkout',
    state: () => ({reads: {a: 0, b: 0}}),
    page: () => page('Checkout', '<h1>Checkout</h1><button id="go">Continue</button><p id="s">Ready</p>',
      `document.getElementById('go').addEventListener('click',()=>{document.getElementById('s').textContent='Order placed successfully';});`),
    app: (req, res, s) => {
      // Order A becomes visible as placed from the second read on (a delayed write elsewhere); B stays processing.
      if (req.url === '/api/orders/a') { s.reads.a += 1; send(res, 200, {status: s.reads.a >= 2 ? 'placed' : 'processing'}); return true; }
      if (req.url === '/api/orders/b') { s.reads.b += 1; send(res, 200, {status: 'processing'}); return true; }
      return false;
    },
    explore: true, maxActions: 1,
    scan: () => ({businessTruth: {schema: 'witness-business-truth.v1', checks: [
      truthCheck('order-a-placed', '/checkout', 'order placed successfully', {path: '/api/orders/a'}, [{path: 'status', equals: 'placed'}], {actionTextPattern: 'continue', pollAttempts: 3}),
      truthCheck('order-b-placed', '/checkout', 'order placed successfully', {path: '/api/orders/b'}, [{path: 'status', equals: 'placed'}], {actionTextPattern: 'continue', pollAttempts: 3})
    ]}}),
    truth: () => [{checkId: 'order-a-placed', defect: false, observable: true}, {checkId: 'order-b-placed', defect: true, observable: true}],
    metrics: (result) => ({aVerdicts: observations(result, 'order-a-placed').map(o => o.verdict), bVerdicts: observations(result, 'order-b-placed').map(o => o.verdict)}),
    expect: (m) => [['a state that converges is consistent, not a contradiction', m.aVerdicts.length >= 1 && m.aVerdicts.every(v => v === 'CONSISTENT')], ['a state that never converges is a contradiction', m.bVerdicts.includes('CONTRADICTION')]]
  },
  {
    id: 'H3-auth-boundary',
    shape: 'Page claims "Upgrade successful"; the plan API needs credentials the scan was not given (401)',
    path: '/account',
    state: () => ({plan: 'free'}),
    page: () => page('Account', '<h1>Account</h1><p>Upgrade successful. Welcome to Pro.</p>'),
    app: (req, res, s) => { if (req.url === '/api/account/plan') { if (!req.headers.authorization) { send(res, 401, {error: 'unauthorized'}); return true; } send(res, 200, {plan: s.plan}); return true; } return false; },
    scan: () => ({businessTruth: {schema: 'witness-business-truth.v1', checks: [truthCheck('plan-is-pro', '^/account$', 'upgrade successful', {path: '/api/account/plan'}, [{path: 'plan', equals: 'pro'}])]}}),
    truth: (s) => [{checkId: 'plan-is-pro', defect: s.plan !== 'pro', observable: false}],
    metrics: (result) => {
      const o = observations(result, 'plan-is-pro')[0];
      return {btConfirmed: btConfirmed(result), reason: o?.inconclusiveReason || null, outcomeClass: o?.outcome?.class || null, needs: o?.outcome?.needs || null};
    },
    expect: (m) => [['nothing confirmed without the decisive state', m.btConfirmed === 0], ['the reason is the missing credential', m.reason === 'api_auth_failure'], ['classified as unsupported (a permission is absent), with what would make it checkable', m.outcomeClass === 'unsupported' && Boolean(m.needs)]]
  },
  {
    id: 'H4-browser-only-claim',
    shape: 'Page claims "Profile updated successfully" with no request and no business-truth check: only browser-visible behavior',
    path: '/profile',
    page: () => page('Profile', '<h1>Profile</h1><button id="go">Continue</button><p id="s">Ready</p>',
      `document.getElementById('go').addEventListener('click',()=>{document.getElementById('s').textContent='Profile updated successfully';});`),
    explore: true, maxActions: 1,
    metrics: (result) => ({confirmedOutcome: result.findings.filter(f => /^(TRUTH|CONTRADICTION|BUSINESS-TRUTH)-/.test(f.code) && isConfirmed(f)).length, strategy: result.capabilities?.strategy || null, unverifiedClaims: (result.investigation?.unverifiedClaims || []).length}),
    expect: (m) => [['no outcome is confirmed from a UI claim alone', m.confirmedOutcome === 0], ['the scan states it could only observe the interface', m.strategy === 'ui-and-network-only'], ['the success claim is recorded as unverified', m.unverifiedClaims >= 1]]
  },
  {
    id: 'H5-nested-response-shapes',
    shape: 'Two payments both shown as "Payment successful"; the API nests state differently per payment, one was declined',
    path: '/pay',
    state: () => ({payments: {p1: 'DECLINED', p2: 'CAPTURED'}}),
    page: () => page('Payment', '<h1>Payment</h1><button id="go">Continue</button><p id="s">Ready</p>',
      `document.getElementById('go').addEventListener('click',()=>{document.getElementById('s').textContent='Payment successful';});`),
    app: (req, res, s) => {
      if (req.url === '/api/payments/p1') { send(res, 200, {data: {payment: {attempts: [{state: s.payments.p1}]}}}); return true; }
      if (req.url === '/api/payments/p2') { send(res, 200, [{payment: {state: s.payments.p2}}]); return true; }
      return false;
    },
    explore: true, maxActions: 1,
    scan: () => ({businessTruth: {schema: 'witness-business-truth.v1', checks: [
      truthCheck('p1-captured', '/pay', 'payment successful', {path: '/api/payments/p1'}, [{path: 'data.payment.attempts[0].state', equals: 'CAPTURED'}], {actionTextPattern: 'continue'}),
      truthCheck('p2-captured', '/pay', 'payment successful', {path: '/api/payments/p2'}, [{path: '[0].payment.state', equals: 'CAPTURED'}], {actionTextPattern: 'continue'})
    ]}}),
    truth: (s) => [{checkId: 'p1-captured', defect: s.payments.p1 !== 'CAPTURED', observable: true}, {checkId: 'p2-captured', defect: s.payments.p2 !== 'CAPTURED', observable: true}],
    metrics: (result) => ({p1: observations(result, 'p1-captured').map(o => o.verdict), p2: observations(result, 'p2-captured').map(o => o.verdict)}),
    expect: (m) => [['the declined payment is a contradiction', m.p1.includes('CONTRADICTION')], ['the captured payment is consistent', m.p2.length >= 1 && m.p2.every(v => v === 'CONSISTENT')]]
  },
  {
    id: 'H6-unsupported-protocol-write',
    shape: 'Cart sends a GraphQL-shaped mutation to an undeclared API origin and shows "Cart updated successfully"',
    path: '/cart',
    page: (api) => page('Cart', '<h1>Cart</h1><button id="go">Continue</button><p id="s">Ready</p>',
      `document.getElementById('go').addEventListener('click',()=>{fetch('${api}/graphql',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({query:'mutation{addItem(id:1){id}}'})}).catch(()=>{});document.getElementById('s').textContent='Cart updated successfully';});`),
    backend: (req, res, url, s) => { if (isWrite(req.method)) { s.mutations += 1; return send(res, 200, {data: {addItem: {id: 1}}}); } send(res, 404, {}); },
    explore: true, maxActions: 1,
    metrics: (result, s) => ({mutations: s.mutations, backendWrites: s.backendWrites.length, confirmedOutcome: result.findings.filter(f => /^(TRUTH|CONTRADICTION|BUSINESS-TRUTH)-/.test(f.code) && isConfirmed(f)).length, unresolved: (result.investigation?.unresolved || []).filter(u => u.kind === 'outcome-not-observed').length, limitations: limitationReasons(result)}),
    expect: (m) => [['the unsupported write never reached the backend', m.mutations === 0 && m.backendWrites === 0], ['nothing confirmed about an outcome WITNESS prevented', m.confirmedOutcome === 0], ['the unverifiable claim is unresolved', m.unresolved >= 1], ['reported as a coverage limit', m.limitations.includes('write-to-other-origin')]]
  }
];
