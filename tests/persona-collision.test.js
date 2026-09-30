import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePersonaCollisions, collisionCandidatesToFindings } from '../src/persona-collision.js';

test('multi-persona collision analyzer records shared-route state divergence as a candidate', () => {
  const pages = [
    { persona:'customer', url:'https://example.test/product', textHash:'customer-product', state:'success', transitions:[] },
    { persona:'seller', url:'https://example.test/product', textHash:'seller-product', state:'forbidden', transitions:[] }
  ];
  const out = analyzePersonaCollisions({pages});
  assert.equal(out.schema,'witness-persona-collisions.v1');
  assert.equal(out.summary.collisionCandidates,1);
  assert.equal(out.candidates[0].type,'shared-route-state-divergence');
  assert.deepEqual(out.candidates[0].personas,['customer','seller']);
  assert.equal(out.candidates[0].classification,'candidate');
  assert.equal(out.candidates[0].noAutomaticDefectClaim,true);
});

test('multi-persona collision analyzer detects divergent outcomes for the same route and action', () => {
  const pages = [
    {
      persona:'customer',
      url:'https://example.test/home',
      transitions:[{
        from:'https://example.test/home',
        action:{kind:'link-navigation',text:'Dashboard'},
        status:'observed',
        before:{url:'https://example.test/home',state:'neutral'},
        after:{url:'https://example.test/dashboard',state:'success'}
      }]
    },
    {
      persona:'unauthorized',
      url:'https://example.test/home',
      transitions:[{
        from:'https://example.test/home',
        action:{kind:'link-navigation',text:'Dashboard'},
        status:'observed',
        before:{url:'https://example.test/home',state:'neutral'},
        after:{url:'https://example.test/login',state:'auth-required'}
      }]
    }
  ];
  const out=analyzePersonaCollisions({pages});
  const candidate=out.candidates.find(c=>c.type==='cross-persona-action-outcome-divergence');
  assert.ok(candidate);
  assert.deepEqual(candidate.personas,['customer','unauthorized']);
  assert.ok(candidate.observations.some(o=>o.destination==='/dashboard'));
  assert.ok(candidate.observations.some(o=>o.destination==='/login'));
});

test('identical cross-persona behavior is not emitted as a collision candidate', () => {
  const pages = [
    { persona:'customer', url:'https://example.test/home', transitions:[{
      from:'https://example.test/home', action:{kind:'link-navigation',text:'Shop'}, status:'observed',
      before:{url:'https://example.test/home',state:'neutral'},
      after:{url:'https://example.test/shop',state:'success'}
    }]},
    { persona:'seller', url:'https://example.test/home', transitions:[{
      from:'https://example.test/home', action:{kind:'link-navigation',text:'Shop'}, status:'observed',
      before:{url:'https://example.test/home',state:'neutral'},
      after:{url:'https://example.test/shop',state:'success'}
    }]}
  ];
  const out=analyzePersonaCollisions({pages});
  assert.equal(out.summary.collisionCandidates,0);
});

test('collision candidates are advisory and never promoted as defects automatically', () => {
  const out = { candidates:[{
    id:'persona-collision:x',
    route:'/home',
    personas:['customer','seller'],
    type:'cross-persona-action-outcome-divergence',
    classification:'candidate',
    requiresPolicyReview:true
  }]};
  const findings=collisionCandidatesToFindings(out);
  assert.equal(findings.length,1);
  assert.equal(findings[0].code,'PERSONA-COLLISION-001');
  assert.equal(findings[0].severity,'review');
  assert.equal(findings[0].status,'candidate');
  assert.equal(findings[0].requiresPolicyReview,true);
});
