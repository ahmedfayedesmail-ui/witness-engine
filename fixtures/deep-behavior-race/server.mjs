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

const body = JSON.stringify({
  schema: 'witness-deep-behavior-fixture.v1',
  scenarios: {
    baseline: BASELINE,
    counterfactual: COUNTERFACTUAL
  },
  invariant: {
    id: 'paid-order-must-not-be-pending',
    type: 'forbidden-state',
    forbiddenState: {
      'order.status': 'pending',
      'order.payment': 'paid'
    }
  },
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
