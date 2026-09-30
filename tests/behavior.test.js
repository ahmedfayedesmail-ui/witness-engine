import test from 'node:test';
import assert from 'node:assert/strict';
import { semanticStatus, contentFingerprint, contractObservation } from '../src/behavior.js';
import { detectBehaviorInvariants } from '../src/invariants.js';
import { choosePersonas, prioritizeActions } from '../src/planner.js';

test('semantic status prioritizes auth and error signals',()=>{
  assert.equal(semanticStatus({text:'Please sign in to continue'}).state,'authRequired');
  assert.equal(semanticStatus({text:'Payment successful'}).state,'success');
  assert.notEqual(contentFingerprint({text:'a'}),contentFingerprint({text:'b'}));
});

test('contract observation records a real transition',()=>{
  const c=contractObservation({before:{url:'https://x.test',text:'Home',textHash:'1',title:'Home'},after:{url:'https://x.test/shop',text:'Shop',textHash:'2',title:'Shop'},network:[{status:200,url:'https://x.test/api'}],action:{text:'Shop',kind:'link-navigation'}});
  assert.equal(c.transition,'route-change');
  assert.equal(c.proofLevel,'observed-transition');
});

test('behavior invariants detect success/failure contradiction',()=>{
  const f=detectBehaviorInvariants({page:'https://x.test',before:{url:'https://x.test',text:'Checkout',textHash:'1'},after:{url:'https://x.test',text:'Payment successful',textHash:'2'},action:{text:'Continue',kind:'safe-candidate'},network:[{status:500,url:'https://x.test/pay'}]});
  assert.ok(f.some(x=>x.code==='TRUTH-001'));
});

test('auto persona planning adds roles found in source',()=>{
  const ids=choosePersonas({requested:['auto'],repository:{roles:['seller','admin']}}).map(x=>x.id);
  assert.deepEqual(ids,['guest','seller','admin','mobile','rtl']);
});

test('planner prioritizes safe navigational actions',()=>{
  const a=prioritizeActions([{kind:'link-navigation',text:'Shop'},{kind:'safe-candidate',text:'Open menu'},{kind:'review-required',text:'Save'}]);
  assert.equal(a[0].kind,'safe-candidate');
});
