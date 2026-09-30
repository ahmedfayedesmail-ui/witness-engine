import test from 'node:test';
import assert from 'node:assert/strict';
import { checkApplies, evaluateBusinessTruthObservation, loadBusinessTruthContractsObject, resolveReadOnlyApiUrl } from '../src/business-truth.js';

test('business truth schema only permits read-only API methods', () => {
  assert.throws(() => loadBusinessTruthContractsObject({schema:'witness-business-truth.v1',checks:[{id:'x',api:{method:'POST',path:'/api/order'}}]}), /non-read-only method/);
  const checks=loadBusinessTruthContractsObject({schema:'witness-business-truth.v1',checks:[{id:'x',api:{method:'GET',path:'/api/order'}}]});
  assert.equal(checks.length,1);
});

test('same-origin API endpoint resolution blocks cross-origin reads', () => {
  assert.equal(resolveReadOnlyApiUrl('https://app.example/checkout','/api/orders/1'),'https://app.example/api/orders/1');
  assert.throws(() => resolveReadOnlyApiUrl('https://app.example/checkout','https://evil.example/api/state'), /same-origin/);
});

test('business truth confirms consistent browser/API state', () => {
  const check={id:'payment-truth',title:'Payment state',browser:{successPattern:'payment successful'},api:{path:'/api/order/42',expectStatus:200},state:{assertions:[{path:'payment_status',equals:'paid'},{path:'status',equals:'paid'}]}};
  const out=evaluateBusinessTruthObservation(check,{browser:{url:'https://app.test/checkout',text:'Payment successful',state:'success',persona:'customer'},api:{url:'https://app.test/api/order/42',status:200,contentType:'application/json',bodyHash:'x',jsonValid:true,json:{payment_status:'paid',status:'paid'}}});
  assert.equal(out.verdict,'CONSISTENT');
  assert.equal(out.finding,null);
});

test('business truth emits a confirmed contradiction when UI success conflicts with API/state', () => {
  const check={id:'payment-truth',title:'Payment state',severity:'high',browser:{successPattern:'payment successful'},api:{path:'/api/order/42',expectStatus:200},state:{assertions:[{path:'payment_status',equals:'paid'},{path:'status',equals:'paid'}]}};
  const out=evaluateBusinessTruthObservation(check,{browser:{url:'https://app.test/checkout',text:'Payment successful',state:'success',persona:'customer'},api:{url:'https://app.test/api/order/42',status:200,contentType:'application/json',bodyHash:'x',jsonValid:true,json:{payment_status:'unpaid',status:'pending'}}});
  assert.equal(out.verdict,'CONTRADICTION');
  assert.equal(out.finding.code,'BUSINESS-TRUTH-001');
  assert.equal(out.finding.confidence,'confirmed');
  assert.equal(out.finding.evidence.api.assertions[0].observed,'unpaid');
});

test('business truth trigger can be constrained by persona and action text', () => {
  const check={id:'x',api:{path:'/api/state'},personas:['customer'],when:{pathPattern:'checkout',actionTextPattern:'pay'}};
  assert.equal(checkApplies(check,{page:{url:'https://app.test/checkout',persona:'customer'},after:{url:'https://app.test/checkout'},action:{text:'Pay now'}}),true);
  assert.equal(checkApplies(check,{page:{url:'https://app.test/checkout',persona:'seller'},after:{url:'https://app.test/checkout'},action:{text:'Pay now'}}),false);
  assert.equal(checkApplies(check,{page:{url:'https://app.test/checkout',persona:'customer'},after:{url:'https://app.test/checkout'},action:{text:'Continue'}}),false);
});


test('business truth runtime performs a read-only same-origin API read through the active browser session', async () => {
  const { runBusinessTruthChecks } = await import('../src/business-truth.js');
  let seen = null;
  const page = {
    url: () => 'https://app.test/checkout',
    evaluate: async (_fn, args) => {
      seen = args;
      return {
        status: 200,
        url: args.target,
        contentType: 'application/json',
        body: JSON.stringify({payment_status:'paid', status:'paid'}),
        truncated: false
      };
    }
  };
  const out = await runBusinessTruthChecks({
    page,
    browserSnapshot:{url:'https://app.test/checkout',text:'Payment successful',state:'success',persona:'customer'},
    after:{url:'https://app.test/checkout',text:'Payment successful',state:'success'},
    action:{text:'Continue'},
    persona:'customer',
    checks:[{id:'payment-state',browser:{successPattern:'payment successful'},api:{method:'GET',path:'/api/order/42',expectStatus:200},state:{assertions:[{path:'payment_status',equals:'paid'},{path:'status',equals:'paid'}]}}]
  });
  assert.equal(out.findings.length,0);
  assert.equal(out.observations[0].verdict,'CONSISTENT');
  assert.equal(seen.requestMethod,'GET');
  assert.equal(seen.target,'https://app.test/api/order/42');
});


test('release gate treats business truth contradictions as logic failures', async () => {
  const { evaluateReleaseGate } = await import('../src/release-gate.js');
  const gate = evaluateReleaseGate({findings:[{code:'BUSINESS-TRUTH-001',severity:'medium',confidence:'confirmed'}],summary:{blocked:[]},coverage:{routeCoverage:1}});
  assert.equal(gate.status,'FAIL');
  assert.equal(gate.metrics.logicConfirmed,1);
});


test('business truth polling clears a transient stale state before contradiction', async () => {
  const { runBusinessTruthChecks } = await import('../src/business-truth.js');
  let reads = 0;
  const page = {
    url: () => 'https://app.test/checkout',
    evaluate: async (_fn, args) => {
      reads += 1;
      const json = reads === 1
        ? {payment_status:'unpaid', status:'pending'}
        : {payment_status:'paid', status:'paid'};
      return {
        status: 200,
        url: args.target,
        contentType: 'application/json',
        body: JSON.stringify(json),
        truncated: false
      };
    }
  };
  const out = await runBusinessTruthChecks({
    page,
    browserSnapshot:{url:'https://app.test/checkout',text:'Payment successful',state:'success',persona:'customer'},
    after:{url:'https://app.test/checkout',text:'Payment successful',state:'success'},
    action:{text:'Continue'},
    persona:'customer',
    checks:[{
      id:'payment-state',
      browser:{successPattern:'payment successful'},
      api:{method:'GET',path:'/api/order/42',expectStatus:200},
      state:{assertions:[
        {path:'payment_status',equals:'paid'},
        {path:'status',equals:'paid'}
      ]},
      verification:{pollAttempts:3,pollIntervalMs:50}
    }]
  });
  assert.equal(reads,2);
  assert.equal(out.findings.length,0);
  assert.equal(out.observations[0].verdict,'CONSISTENT');
  assert.equal(out.observations[0].verification.attempts.length,2);
  assert.equal(out.observations[0].verification.attempts[0].verdict,'CONTRADICTION');
  assert.equal(out.observations[0].verification.attempts[1].verdict,'CONSISTENT');
});


test('cross-origin API endpoints require an explicit exact origin allowlist', () => {
  assert.throws(
    () => loadBusinessTruthContractsObject({
      schema:'witness-business-truth.v1',
      checks:[{id:'x',api:{method:'GET',path:'https://data.example/api/state',observation:{mode:'cross-origin'}}}]
    }),
    /explicitly allow at least one cross-origin origin/
  );
  assert.throws(
    () => loadBusinessTruthContractsObject({
      schema:'witness-business-truth.v1',
      checks:[{id:'x',api:{method:'GET',path:'https://data.example/api/state',observation:{mode:'cross-origin',allowedOrigins:['https://data.example/app']}}}]
    }),
    /origins only/
  );
  const checks=loadBusinessTruthContractsObject({
    schema:'witness-business-truth.v1',
    checks:[{
      id:'x',
      api:{
        method:'GET',
        path:'https://data.example/api/state',
        observation:{mode:'cross-origin',allowedOrigins:['https://data.example'],headersFromEnv:{Authorization:'WITNESS_TEST_AUTH'}}
      }
    }]
  });
  assert.equal(checks[0].api.observation.mode,'cross-origin');
});

test('explicitly approved cross-origin URL resolves while unapproved origins remain blocked', () => {
  assert.equal(
    resolveReadOnlyApiUrl(
      'https://app.example/checkout',
      'https://data.example/api/state',
      {allowedOrigins:['https://data.example']}
    ),
    'https://data.example/api/state'
  );
  assert.throws(
    () => resolveReadOnlyApiUrl(
      'https://app.example/checkout',
      'https://other.example/api/state',
      {allowedOrigins:['https://data.example']}
    ),
    /exact origin is explicitly approved/
  );
});

test('cross-origin runtime observation uses environment-backed headers and omits browser credentials', async () => {
  const { runBusinessTruthChecks } = await import('../src/business-truth.js');
  process.env.WITNESS_TEST_AUTH='Bearer test-token';
  let seen=null;
  const page={
    url:()=> 'https://app.example/checkout',
    evaluate:async (_fn,args)=>{
      seen=args;
      return {
        status:200,
        url:args.target,
        contentType:'application/json',
        body:JSON.stringify({payment_status:'paid',status:'confirmed'}),
        truncated:false
      };
    }
  };
  const out=await runBusinessTruthChecks({
    page,
    browserSnapshot:{url:'https://app.example/checkout',text:'Payment successful',state:'success',persona:'customer'},
    after:{url:'https://app.example/checkout',text:'Payment successful',state:'success'},
    persona:'customer',
    checks:[{
      id:'payment-state-cross-origin',
      browser:{successPattern:'Payment successful'},
      api:{
        method:'GET',
        path:'https://data.example/rest/v1/orders?select=payment_status,status&limit=1',
        expectStatus:200,
        observation:{
          mode:'cross-origin',
          allowedOrigins:['https://data.example'],
          headersFromEnv:{Authorization:'WITNESS_TEST_AUTH'}
        }
      },
      state:{assertions:[
        {path:'payment_status',equals:'paid'},
        {path:'status',equals:'confirmed'}
      ]}
    }]
  });
  delete process.env.WITNESS_TEST_AUTH;
  assert.equal(out.findings.length,0);
  assert.equal(out.observations[0].verdict,'CONSISTENT');
  assert.equal(seen.mode,'cors');
  assert.equal(seen.credentials,'omit');
  assert.deepEqual(Object.keys(seen.headers),['Authorization']);
  assert.equal(seen.headers.Authorization,'Bearer test-token');
  assert.equal(out.observations[0].api.observation.mode,'cross-origin');
  assert.deepEqual(out.observations[0].api.observation.headerNames,['Authorization']);
});


test('business truth endpoint templates can bind a browser return query value without exposing it as contract text', () => {
  assert.equal(
    resolveReadOnlyApiUrl(
      'https://app.example/checkout?velora_order_id=order-42',
      'https://data.example/rest/v1/orders?id=eq.{{query:velora_order_id}}&select=id',
      {allowedOrigins:['https://data.example']}
    ),
    'https://data.example/rest/v1/orders?id=eq.order-42&select=id'
  );
  assert.throws(
    () => resolveReadOnlyApiUrl(
      'https://app.example/checkout',
      'https://data.example/rest/v1/orders?id=eq.{{query:velora_order_id}}',
      {allowedOrigins:['https://data.example']}
    ),
    /requires browser query parameter/
  );
});
