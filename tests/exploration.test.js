import test from 'node:test';
import assert from 'node:assert/strict';
import { settlePage, classifyAction } from '../src/exploration.js';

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


test('read-only product details are a safe candidate', () => {
  assert.equal(classifyAction('Click for more information about the product Apple Juice','section'),'safe-candidate');
});

test('Juice Shop cookie consent label is classified as a safe banner dismissal', () => {
  assert.equal(classifyAction('Me want it!','button'),'safe-candidate');
  assert.equal(classifyAction('Me want it! Accept cookies','button'),'safe-candidate');
});

test('commerce mutations remain blocked after allowing non-mutating guest navigation', () => {
  assert.equal(classifyAction('Buy product','button'),'blocked-destructive');
  assert.equal(classifyAction('Purchase product','button'),'blocked-destructive');
  assert.equal(classifyAction('Delete product','button'),'blocked-destructive');
});
