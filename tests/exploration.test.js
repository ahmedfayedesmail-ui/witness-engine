import test from 'node:test';
import assert from 'node:assert/strict';
import { settlePage, readServiceWorkerState } from '../src/exploration.js';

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


test('readServiceWorkerState retries a transient navigation context loss', async () => {
  let evaluations = 0;
  const page = {
    evaluate: async () => {
      evaluations += 1;
      if (evaluations === 1) {
        throw new Error('page.evaluate: Execution context was destroyed, most likely because of a navigation');
      }
      return {
        available: true,
        controller: 'http://app.test/sw.js',
        registrations: [{
          scope: 'http://app.test/',
          scriptUrl: 'http://app.test/sw.js',
          state: 'activated',
          controlled: true
        }]
      };
    },
    waitForLoadState: async () => {},
    waitForTimeout: async () => {}
  };

  const out = await readServiceWorkerState(page);
  assert.equal(out.available, true);
  assert.equal(out.registrations[0].controlled, true);
  assert.equal(evaluations, 2);
});