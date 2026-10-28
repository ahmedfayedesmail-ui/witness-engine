import test from 'node:test';
import assert from 'node:assert/strict';
import { businessTruthScopeWarnings, checkApplies, evaluateBusinessTruthObservation, loadBusinessTruthContractsObject, resolveReadOnlyApiUrl } from '../src/business-truth.js';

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
  const check={id:'payment-truth',title:'Payment state',severity:'high',when:{pathPattern:'/checkout'},browser:{successPattern:'payment successful'},api:{path:'/api/order/42',expectStatus:200},state:{assertions:[{path:'payment_status',equals:'paid'},{path:'status',equals:'paid'}]}};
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
      when:{pathPattern:'/checkout'},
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


// Regression tests: evidence that cannot justify a confirmed contradiction must stay INCONCLUSIVE.
const scopedPaymentCheck = (overrides = {}) => ({
  id:'payment-truth',
  title:'Payment state',
  when:{pathPattern:'/checkout'},
  browser:{successPattern:'payment successful'},
  api:{path:'/api/order/42',expectStatus:200},
  state:{assertions:[{path:'status',equals:'paid'}]},
  ...overrides
});
const successBrowser = {url:'https://app.test/checkout',text:'Payment successful',state:'success',persona:'customer'};
const jsonApi = (status, json, extra = {}) => ({url:'https://app.test/api/order/42',status,contentType:'application/json',bodyHash:'x',jsonValid:json !== null,json,...extra});

function assertInconclusive(out, reason) {
  assert.equal(out.verdict,'INCONCLUSIVE');
  assert.equal(out.finding,null);
  assert.equal(out.inconclusiveReason,reason);
  assert.equal(out.observation.inconclusiveReason,reason);
}

test('business truth treats API authentication failures as inconclusive, not contradictions', () => {
  for (const status of [401, 403, 407]) {
    assertInconclusive(evaluateBusinessTruthObservation(scopedPaymentCheck(),{browser:successBrowser,api:jsonApi(status,{error:'unauthorized'})}),'api_auth_failure');
  }
  // Without an explicit expectStatus an auth failure must not pass either.
  assertInconclusive(evaluateBusinessTruthObservation(scopedPaymentCheck({api:{path:'/api/order/42'},state:{assertions:[]}}),{browser:successBrowser,api:jsonApi(401,null)}),'api_auth_failure');
});

test('business truth treats status 0 (opaque redirect) and 3xx as inconclusive and never as a pass', () => {
  assertInconclusive(evaluateBusinessTruthObservation(scopedPaymentCheck(),{browser:successBrowser,api:jsonApi(0,null,{contentType:null})}),'api_status_0_opaque_or_redirected');
  // Previously status 0 with no assertions and no expectStatus was CONSISTENT because 0 < 400.
  const noAssertions = scopedPaymentCheck({api:{path:'/api/order/42'},state:{assertions:[]}});
  const opaque = evaluateBusinessTruthObservation(noAssertions,{browser:successBrowser,api:jsonApi(0,null,{contentType:null})});
  assertInconclusive(opaque,'api_status_0_opaque_or_redirected');
  assert.equal(opaque.apiOk,false);
  assertInconclusive(evaluateBusinessTruthObservation(noAssertions,{browser:successBrowser,api:jsonApi(302,null)}),'api_redirected');
});

test('business truth treats unavailable API responses as inconclusive', () => {
  for (const status of [429, 500, 503]) {
    assertInconclusive(evaluateBusinessTruthObservation(scopedPaymentCheck(),{browser:successBrowser,api:jsonApi(status,null)}),'api_unavailable');
  }
});

test('business truth treats non-JSON and truncated bodies as inconclusive when assertions need the body', () => {
  const html = {url:'https://app.test/api/order/42',status:200,contentType:'text/html',bodyHash:'x',jsonValid:false,json:null};
  assertInconclusive(evaluateBusinessTruthObservation(scopedPaymentCheck(),{browser:successBrowser,api:html}),'api_body_not_json');
  assertInconclusive(evaluateBusinessTruthObservation(scopedPaymentCheck(),{browser:successBrowser,api:jsonApi(200,null,{jsonValid:false,truncated:true})}),'api_body_truncated');
  // A truncated body that still parsed must not be trusted either.
  assertInconclusive(evaluateBusinessTruthObservation(scopedPaymentCheck(),{browser:successBrowser,api:jsonApi(200,{status:'pending'},{truncated:true})}),'api_body_truncated');
});

test('business truth treats a success claim next to mustNotContain text as ambiguous', () => {
  const check = scopedPaymentCheck({browser:{successPattern:'payment successful',mustNotContain:['error']}});
  const browser = {...successBrowser,text:'Payment successful. An error occurred while saving your receipt.'};
  assertInconclusive(evaluateBusinessTruthObservation(check,{browser,api:jsonApi(200,{status:'pending'})}),'browser_claim_ambiguous_forbidden_text');
  // Forbidden text must also block a CONSISTENT pass.
  assertInconclusive(evaluateBusinessTruthObservation(check,{browser,api:jsonApi(200,{status:'paid'})}),'browser_claim_ambiguous_forbidden_text');
  // mustNotContain is how a contract excludes negated wording that its successPattern also matches.
  const negated = scopedPaymentCheck({browser:{successPattern:'success',mustNotContain:['unsuccessful']}});
  assertInconclusive(evaluateBusinessTruthObservation(negated,{browser:{...successBrowser,text:'Payment unsuccessful'},api:jsonApi(200,{status:'failed'})}),'browser_claim_ambiguous_forbidden_text');
});

test('business truth does not confirm contradictions for checks without when.pathPattern', () => {
  const unscoped = scopedPaymentCheck({when:undefined});
  assert.equal(checkApplies(unscoped,{page:{url:'https://app.test/orders/history',persona:'customer'}}),true);
  const out = evaluateBusinessTruthObservation(unscoped,{browser:{...successBrowser,url:'https://app.test/orders/history'},api:jsonApi(200,{status:'pending'})});
  assertInconclusive(out,'check_scope_unbounded');
  const actionOnly = scopedPaymentCheck({when:{actionTextPattern:'pay'}});
  assertInconclusive(evaluateBusinessTruthObservation(actionOnly,{browser:successBrowser,api:jsonApi(200,{status:'pending'})}),'check_scope_unbounded');
});

test('business truth still confirms contradictions backed by usable evidence', () => {
  const stale = evaluateBusinessTruthObservation(scopedPaymentCheck(),{browser:successBrowser,api:jsonApi(200,{status:'pending'})});
  assert.equal(stale.verdict,'CONTRADICTION');
  assert.equal(stale.finding.confidence,'confirmed');
  assert.equal(stale.inconclusiveReason,null);
  // An explicit expectStatus that the API answers with a definite non-auth status stays a contradiction.
  const missing = evaluateBusinessTruthObservation(scopedPaymentCheck(),{browser:successBrowser,api:jsonApi(404,{error:'not found'})});
  assert.equal(missing.verdict,'CONTRADICTION');
  assert.equal(missing.finding.evidence.api.status,404);
});

test('business truth runtime passes truncation into the verdict and keeps polling on opaque redirects', async () => {
  const { runBusinessTruthChecks } = await import('../src/business-truth.js');
  const runOnce = async (raw) => {
    let reads = 0;
    const page = {url: () => 'https://app.test/checkout', evaluate: async (_fn, args) => { reads += 1; return {url:args.target,...raw}; }};
    const out = await runBusinessTruthChecks({
      page,
      browserSnapshot:successBrowser,
      after:successBrowser,
      action:{text:'Continue'},
      persona:'customer',
      checks:[{...scopedPaymentCheck(),api:{method:'GET',path:'/api/order/42',expectStatus:200},verification:{pollAttempts:2,pollIntervalMs:50}}]
    });
    return { out, reads };
  };

  const truncated = await runOnce({status:200,contentType:'application/json',body:JSON.stringify({status:'pending'}),truncated:true});
  assert.equal(truncated.out.findings.length,0);
  assert.equal(truncated.out.observations[0].verdict,'INCONCLUSIVE');
  assert.equal(truncated.out.observations[0].inconclusiveReason,'api_body_truncated');
  assert.equal(truncated.out.observations[0].api.truncated,true);

  const opaque = await runOnce({status:0,contentType:null,body:'',truncated:false});
  assert.equal(opaque.reads,2);
  assert.equal(opaque.out.findings.length,0);
  assert.equal(opaque.out.observations[0].verdict,'INCONCLUSIVE');
  assert.deepEqual(opaque.out.observations[0].verification.attempts.map(a => a.inconclusiveReason),['api_status_0_opaque_or_redirected','api_status_0_opaque_or_redirected']);
});

test('business truth warns about loaded checks that make a claim without when.pathPattern', () => {
  const checks = loadBusinessTruthContractsObject({schema:'witness-business-truth.v1',checks:[
    {id:'unscoped-pattern',browser:{successPattern:'payment successful'},api:{path:'/api/order/42'}},
    {id:'unscoped-contains',when:{actionTextPattern:'pay'},browser:{mustContain:['Paid']},api:{path:'/api/order/42'}},
    {id:'scoped',when:{pathPattern:'/checkout'},browser:{successPattern:'payment successful'},api:{path:'/api/order/42'}},
    {id:'no-claim',api:{path:'/api/health'}}
  ]});
  const warnings = businessTruthScopeWarnings(checks);
  assert.deepEqual(warnings.map(w => w.checkId),['unscoped-pattern','unscoped-contains']);
  for (const warning of warnings) {
    assert.equal(warning.code,'BUSINESS-TRUTH-SCOPE-UNBOUNDED');
    assert.match(warning.message,/never a confirmed contradiction/);
  }
  assert.deepEqual(businessTruthScopeWarnings([]),[]);
});
