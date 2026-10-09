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


test('visible interaction changes prevent false BEHAVIOR-001 when text stays unchanged', () => {
  const before = {
    url:'https://juice.test/#/',
    title:'OWASP Juice Shop',
    text:'This website uses fruit cookies. Me want it!',
    textHash:'same-text',
    interactiveCount:12,
    interactiveHash:'cookie-visible',
    formCount:0
  };
  const after = {
    ...before,
    interactiveCount:11,
    interactiveHash:'cookie-hidden'
  };
  const action = {text:'Me want it!',kind:'safe-candidate'};

  assert.notEqual(contentFingerprint(before),contentFingerprint(after));
  const observation = contractObservation({before,after,network:[],action});
  assert.equal(observation.transition,'state-change');
  assert.equal(observation.proofLevel,'observed-transition');
  assert.equal(detectBehaviorInvariants({page:before.url,before,after,action,network:[]}).some(f=>f.code==='BEHAVIOR-001'),false);
});

test('BEHAVIOR-001 remains when text, URL, and visible interaction signature are unchanged', () => {
  const snapshot = {
    url:'https://app.test/',
    title:'Home',
    text:'Home',
    textHash:'same-text',
    interactiveCount:4,
    interactiveHash:'same-controls',
    formCount:0
  };
  const findings = detectBehaviorInvariants({
    page:snapshot.url,before:snapshot,after:{...snapshot},action:{text:'No-op',kind:'safe-candidate'},network:[]
  });
  assert.ok(findings.some(f=>f.code==='BEHAVIOR-001'));
});
