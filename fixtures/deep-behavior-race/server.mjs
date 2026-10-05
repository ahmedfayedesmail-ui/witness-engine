import http from 'node:http';

const port = Number(process.env.PORT || 9781);

const BASELINE = Object.freeze([
  {
    id: 'e1',
    sequence: 1,
    kind: 'order-created',
    actor: 'customer',
    source: 'application',
    name: 'create-order',
    beforeState: 'S0',
    afterState: 'S1',
    semantics: { orderStatus: 'draft', paymentStatus: 'unpaid' },
    evidenceRefs: ['fixture:e1']
  },
  {
    id: 'e2',
    sequence: 2,
    kind: 'order-committed',
    actor: 'system',
    source: 'application',
    name: 'commit-order',
    beforeState: 'S1',
    afterState: 'S2',
    semantics: { orderStatus: 'confirmed', paymentStatus: 'unpaid' },
    evidenceRefs: ['fixture:e2']
  },
  {
    id: 'e3',
    sequence: 3,
    kind: 'payment-authorized',
    actor: 'provider',
    source: 'provider',
    name: 'authorize-payment',
    beforeState: 'S2',
    afterState: 'S3',
    semantics: { orderStatus: 'confirmed', paymentStatus: 'authorized' },
    evidenceRefs: ['fixture:e3']
  },
  {
    id: 'e4',
    sequence: 4,
    kind: 'payment-webhook',
    actor: 'provider',
    source: 'webhook',
    name: 'consume-payment-webhook',
    beforeState: 'S3',
    afterState: 'S4',
    semantics: { orderStatus: 'confirmed', paymentStatus: 'paid' },
    evidenceRefs: ['fixture:e4']
  }
]);

const COUNTERFACTUAL = Object.freeze([
  BASELINE[0],
  {
    ...BASELINE[2],
    id: 'e3-cf',
    sequence: 2,
    beforeState: 'S1',
    afterState: 'S3-cf',
    semantics: { orderStatus: 'draft', paymentStatus: 'authorized' },
    evidenceRefs: ['fixture:e3-cf']
  },
  {
    ...BASELINE[3],
    id: 'e4-cf',
    sequence: 3,
    beforeState: 'S3-cf',
    afterState: 'Sbad',
    semantics: { orderStatus: 'pending', paymentStatus: 'paid' },
    evidenceRefs: ['fixture:e4-cf']
  },
  {
    ...BASELINE[1],
    id: 'e2-cf',
    sequence: 4,
    beforeState: 'Sbad',
    afterState: 'Sfinal',
    semantics: { orderStatus: 'confirmed', paymentStatus: 'paid' },
    evidenceRefs: ['fixture:e2-cf']
  }
]);



const DUPLICATE_RETRY_BASELINE = Object.freeze([
  { id: 'd1', sequence: 1, kind: 'order-created', actor: 'customer', source: 'application', name: 'create-order', beforeState: 'D0', afterState: 'D1', semantics: { orderStatus: 'confirmed', paymentStatus: 'unpaid', fulfillmentCount: 0 }, evidenceRefs: ['fixture:d1'] },
  { id: 'd2', sequence: 2, kind: 'payment-authorized', actor: 'provider', source: 'provider', name: 'authorize-payment', beforeState: 'D1', afterState: 'D2', semantics: { orderStatus: 'confirmed', paymentStatus: 'authorized', fulfillmentCount: 0 }, evidenceRefs: ['fixture:d2'] },
  { id: 'd3', sequence: 3, kind: 'idempotency-check-A', actor: 'webhook-A', source: 'webhook', name: 'check-event-unseen-A', beforeState: 'D2', afterState: 'D3', semantics: { eventSeen: false, fulfillmentCount: 0 }, evidenceRefs: ['fixture:d3'] },
  { id: 'd4', sequence: 4, kind: 'fulfillment-A', actor: 'webhook-A', source: 'application', name: 'fulfill-order-A', beforeState: 'D3', afterState: 'D4', semantics: { orderStatus: 'fulfilled', paymentStatus: 'paid', fulfillmentCount: 1 }, evidenceRefs: ['fixture:d4'] },
  { id: 'd5', sequence: 5, kind: 'idempotency-check-B', actor: 'webhook-B', source: 'webhook', name: 'check-event-seen-B', beforeState: 'D4', afterState: 'D5', semantics: { eventSeen: true, fulfillmentCount: 1 }, evidenceRefs: ['fixture:d5'] },
  { id: 'd6', sequence: 6, kind: 'duplicate-rejected', actor: 'webhook-B', source: 'application', name: 'skip-duplicate-B', beforeState: 'D5', afterState: 'D6', semantics: { duplicate: true, fulfillmentCount: 1 }, evidenceRefs: ['fixture:d6'] }
]);

const DUPLICATE_RETRY_COUNTERFACTUAL = Object.freeze([
  DUPLICATE_RETRY_BASELINE[0],
  DUPLICATE_RETRY_BASELINE[1],
  { ...DUPLICATE_RETRY_BASELINE[2], id: 'd3-cf', sequence: 3, actor: 'webhook-A', name: 'check-event-unseen-A', afterState: 'D3-cf', semantics: { eventSeen: false, fulfillmentCount: 0 }, evidenceRefs: ['fixture:d3-cf'] },
  { ...DUPLICATE_RETRY_BASELINE[2], id: 'd4-cf', sequence: 4, kind: 'idempotency-check-B', actor: 'webhook-B', name: 'check-event-unseen-B', beforeState: 'D3-cf', afterState: 'D4-cf', semantics: { eventSeen: false, fulfillmentCount: 0 }, evidenceRefs: ['fixture:d4-cf'] },
  { ...DUPLICATE_RETRY_BASELINE[3], id: 'd5-cf', sequence: 5, kind: 'fulfillment-A', beforeState: 'D4-cf', afterState: 'D5-cf', semantics: { orderStatus: 'fulfilled', paymentStatus: 'paid', fulfillmentCount: 1 }, evidenceRefs: ['fixture:d5-cf'] },
  { ...DUPLICATE_RETRY_BASELINE[3], id: 'd6-cf', sequence: 6, kind: 'fulfillment-B', actor: 'webhook-B', name: 'fulfill-order-B', beforeState: 'D5-cf', afterState: 'Dbad', semantics: { orderStatus: 'fulfilled', paymentStatus: 'paid', fulfillmentCount: 2 }, evidenceRefs: ['fixture:d6-cf'] }
]);

const DUPLICATE_RETRY_INVARIANT = Object.freeze({
  id: 'fulfillment-must-be-at-most-once',
  type: 'forbidden-state',
  forbiddenState: { 'order.fulfillmentCount': 2 }
});

const DUPLICATE_RETRY_INTERVENTION = Object.freeze({
  type: 'reorder-concurrent-idempotency-check',
  description: 'allow retry-B to observe the same unseen event before attempt-A commits fulfillment',
  bounded: true,
  safe: true,
  safeFixtureOnly: true
});

const body = JSON.stringify({
  schema: 'witness-deep-behavior-fixture.v1',
  scenarios: {
    baseline: BASELINE,
    counterfactual: COUNTERFACTUAL,
    duplicateRetryBaseline: DUPLICATE_RETRY_BASELINE,
    duplicateRetryCounterfactual: DUPLICATE_RETRY_COUNTERFACTUAL
  },
  invariant: {
    id: 'paid-order-must-not-be-pending',
    type: 'forbidden-state',
    forbiddenState: {
      'order.status': 'pending',
      'order.payment': 'paid'
    }
  },
  duplicateRetryInvariant: DUPLICATE_RETRY_INVARIANT,
  duplicateRetryIntervention: DUPLICATE_RETRY_INTERVENTION,
  intervention: {
    type: 'reorder',
    description: 'consume payment webhook before canonical order commit',
    bounded: true,
    safe: true,
    safeFixtureOnly: true
  }
});

http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  if (req.method === 'GET' && url.pathname === '/scenario') {
    res.writeHead(200, {'content-type': 'application/json', 'cache-control': 'no-store'});
    res.end(body);
    return;
  }

  res.writeHead(404, {'content-type': 'application/json'});
  res.end(JSON.stringify({error: 'not-found'}));
}).listen(port, '127.0.0.1', () => {
  console.log('Deep behavior race fixture listening on http://127.0.0.1:' + port);
});
