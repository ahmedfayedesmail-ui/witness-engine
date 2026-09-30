import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCoverage } from '../src/coverage.js';
import { buildSarif } from '../src/sarif.js';
import { defaultSafetyPolicy, mergeSafetyPolicy } from '../src/policy.js';

test('coverage reports uncovered repository route paths and persona coverage',()=>{
  const result=buildCoverage({
    repository:{routes:['/','/shop','/checkout']},
    startUrl:'https://x.test/',
    pages:[{url:'https://x.test/',persona:'guest',actions:[{},{}],transitions:[{}]},{url:'https://x.test/shop',persona:'seller',actions:[{}],transitions:[{},{}]}],
    personas:[{id:'guest'},{id:'seller'}]
  });
  assert.equal(result.repositoryRouteCandidates,3);
  assert.ok(result.uncoveredRoutePaths.includes('/checkout'));
  assert.equal(result.byPersona.guest.transitions,1);
  assert.equal(result.byPersona.seller.uniqueRoutes,1);
});

test('SARIF maps high/medium/low findings to error/warning/note',()=>{
  const sarif=buildSarif({findings:[
    {code:'A',title:'High',severity:'high',page:'https://x.test/a',persona:'guest'},
    {code:'B',title:'Medium',severity:'medium',page:'https://x.test/b'},
    {code:'C',title:'Low',severity:'low',page:'https://x.test/c'}
  ]});
  assert.equal(sarif.version,'2.1.0');
  assert.deepEqual(sarif.runs[0].results.map(x=>x.level),['error','warning','note']);
});

test('safety policy stays destructive-by-default and can only be tightened/extended',()=>{
  const base=defaultSafetyPolicy();
  const merged=mergeSafetyPolicy({blockedTerms:['erase'],allowedOrigins:['https://staging.test']});
  assert.equal(base.destructiveActions,'blocked');
  assert.equal(merged.destructiveActions,'blocked');
  assert.ok(merged.blockedTerms.includes('erase'));
  assert.ok(merged.redaction.includes('authorization'));
  assert.deepEqual(merged.allowedOrigins,['https://staging.test']);
});
