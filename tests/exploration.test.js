import test from 'node:test';
import assert from 'node:assert/strict';
import { settlePage, classifyAction, selectSafeActions } from '../src/exploration.js';

function fakePage(snapshots) {
  let index = 0;
  return {
    evaluate: async () => snapshots[Math.min(index++, snapshots.length - 1)],
    waitForTimeout: async (ms) => new Promise(resolve => setTimeout(resolve, ms))
  };
}

const base = {
  url:'https://app.test/checkout',
  title:'Checkout',
  textHash:'a',
  state:'neutral',
  interactiveCount:2,
  formCount:1,
  documentLanguage:'en',
  documentDirection:'ltr',
  documentOverflow:{scrollWidth:1000,clientWidth:1000}
};

test('settlePage returns once observable state is stable', async () => {
  const page = fakePage([base, {...base, textHash:'b',state:'success'}, {...base,textHash:'b',state:'success'}]);
  const out = await settlePage(page,{maxWaitMs:1000,intervalMs:1,stableSamples:2});
  assert.equal(out.snapshot.textHash,'b');
  assert.equal(out.settlement.stable,true);
  assert.equal(out.settlement.attempts,2);
});

test('settlePage records bounded uncertainty when state never stabilizes', async () => {
  let tick = 0;
  const page = {
    evaluate: async () => ({...base,textHash:String.fromCharCode(97 + tick++)}),
    waitForTimeout: async (ms) => new Promise(resolve => setTimeout(resolve, ms))
  };
  const out = await settlePage(page,{maxWaitMs:5,intervalMs:2,stableSamples:2});
  assert.equal(out.settlement.stable,false);
  assert.equal(out.settlement.schema,'witness-page-settlement.v1');
});


test('settlePage recovers from a transient navigation evaluation failure', async () => {
  let calls = 0;
  const page = {
    evaluate: async () => {
      calls += 1;
      if (calls === 2) {
        throw new Error('page.evaluate: Execution context was destroyed, most likely because of a navigation');
      }
      return {...base, textHash:'stable'};
    },
    waitForTimeout: async () => {}
  };

  const out = await settlePage(page,{maxWaitMs:1000,intervalMs:1,stableSamples:2});
  assert.equal(out.snapshot.textHash,'stable');
  assert.equal(out.settlement.stable,true);
  assert.equal(out.settlement.attempts,2);
});


test('safe exploration refuses executable and non-web URI links', () => {
  assert.equal(classifyAction('Open', 'a', 'javascript:alert(1)'), 'blocked-unsafe-navigation');
  assert.equal(classifyAction('Open', 'a', 'data:text/html,<script>alert(1)</script>'), 'blocked-unsafe-navigation');
  assert.equal(classifyAction('Open', 'a', 'mailto:test@example.com'), 'blocked-unsafe-navigation');
  assert.equal(classifyAction('Open', 'a', '/safe/path'), 'link-navigation');
  const actions = selectSafeActions([
    {tag:'a',href:'javascript:alert(1)',text:'Open',visible:true,disabled:false,locatorIndex:0},
    {tag:'a',href:'/safe',text:'Open',visible:true,disabled:false,locatorIndex:1}
  ], 10);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].href, '/safe');
});
