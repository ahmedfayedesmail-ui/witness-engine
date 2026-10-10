import test from 'node:test';
import assert from 'node:assert/strict';
import { settlePage, withNavigationContextRetry } from '../src/exploration.js';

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

test('withNavigationContextRetry recovers from same-origin execution-context loss', async () => {
  let currentUrl = 'http://app.test/';
  let operationCalls = 0;
  const controlledSnapshot = {
    url:'http://app.test/controlled',
    title:'Controlled',
    text:'',
    textHash:'controlled',
    state:'neutral',
    interactiveCount:0,
    formCount:0,
    documentLanguage:'en',
    documentDirection:'ltr',
    documentOverflow:{scrollWidth:100,clientWidth:100}
  };
  const page = {
    url:() => currentUrl,
    evaluate:async () => controlledSnapshot,
    waitForTimeout:async () => {}
  };

  const result = await withNavigationContextRetry(page, async () => {
    operationCalls += 1;
    if (operationCalls === 1) {
      currentUrl = 'http://app.test/controlled';
      throw new Error('Execution context was destroyed, most likely because of a navigation');
    }
    return 'read-complete';
  }, {
    expectedOrigin:'http://app.test',
    expectedUrl:'http://app.test/',
    retryDelayMs:0
  });

  assert.equal(result.value,'read-complete');
  assert.equal(operationCalls,2);
  assert.equal(result.navigationRetries,1);
  assert.equal(result.snapshot.url,'http://app.test/controlled');
});

test('withNavigationContextRetry rejects a cross-origin destination before reading the DOM', async () => {
  let operationCalled = false;
  const page = {
    url:() => 'https://outside.test/private',
    waitForTimeout:async () => {}
  };

  await assert.rejects(
    withNavigationContextRetry(page, async () => {
      operationCalled = true;
      return 'must-not-run';
    }, {
      expectedOrigin:'http://app.test',
      expectedUrl:'http://app.test/'
    }),
    /Page URL differs from the authorized scan origin/
  );
  assert.equal(operationCalled,false);
});
