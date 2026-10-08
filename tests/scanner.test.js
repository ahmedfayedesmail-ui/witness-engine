import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSeededRoutes, runInitialBusinessTruthChecks, safeNetworkEndpoint } from '../src/scanner.js';

test('focused scan preserves the exact start route',()=>{
  const url='https://velora.test/';
  const routes=buildSeededRoutes({
    url,
    repository:{routes:['/','/shop','/seller','/admin']},
    mode:'focus',
    focus:'seller',
    discoveredRoutes:[
      'https://velora.test/',
      'https://velora.test/shop',
      'https://velora.test/seller',
      'https://velora.test/admin'
    ]
  });

  assert.ok(routes.includes(url));
  assert.ok(routes.includes('https://velora.test/seller'));
  assert.ok(!routes.includes('https://velora.test/admin'));
  assert.ok(!routes.includes('https://velora.test/shop'));
});


test('initial business truth checks run on the first route without a browser transition', async () => {
  const page = {
    url: () => 'https://app.test/basket',
    evaluate: async (_fn, args) => ({
      status: 401,
      url: args.target,
      contentType: 'text/plain',
      body: 'Unauthorized',
      truncated: false
    })
  };
  const out = await runInitialBusinessTruthChecks({
    page,
    browserSnapshot:{
      url:'https://app.test/basket',
      text:'Your Basket Checkout',
      state:'neutral'
    },
    persona:'guest',
    checks:[
      {
        id:'guest-basket-boundary',
        personas:['guest'],
        browser:{mustContain:['Your Basket','Checkout']},
        api:{method:'GET',path:'/rest/basket/undefined',expectStatus:401}
      },
      {
        id:'transition-only',
        personas:['guest'],
        when:{actionTextPattern:'checkout'},
        browser:{mustContain:['Checkout']},
        api:{method:'GET',path:'/rest/basket/undefined',expectStatus:401}
      }
    ]
  });
  assert.equal(out.findings.length,0);
  assert.equal(out.observations.length,1);
  assert.equal(out.observations[0].verdict,'CONSISTENT');
  assert.equal(out.observations[0].api.status,401);
});


test('scanner network endpoint evidence redacts sensitive pathname segments', () => {
  const result = safeNetworkEndpoint(
    'https://app.example/reset/person@example.com/token/reset-token-SYNTHETIC123/eyJaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.bb.cc?token=SYNTHETIC-TOKEN#fragment'
  );
  assert.equal(result.queryPresent, true);
  assert.equal(result.fragmentPresent, true);
  assert.equal(result.endpoint.includes('person@example.com'), false);
  assert.equal(result.endpoint.includes('reset-token-SYNTHETIC123'), false);
  assert.equal(result.endpoint.includes('eyJaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.bb.cc'), false);
});
