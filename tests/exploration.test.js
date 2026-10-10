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

test('settlePage retries a transient execution-context loss for a same-origin document navigation', async () => {
  let evaluations = 0;
  const page = {
    evaluate: async () => {
      evaluations += 1;
      if (evaluations === 1) {
        throw new Error('page.evaluate: Execution context was destroyed, most likely because of a navigation');
      }
      return {...base, url:'https://app.test/controlled', textHash:'after-navigation'};
    },
    waitForTimeout: async () => {}
  };
  const out = await settlePage(page, {
    maxWaitMs:100,
    intervalMs:1,
    stableSamples:2,
    expectedOrigin:'https://app.test'
  });
  assert.equal(out.snapshot.url,'https://app.test/controlled');
  assert.equal(out.settlement.stable,true);
  assert.equal(out.settlement.navigationRetries,1);
});

test('settlePage refuses to recover into a different origin', async () => {
  let evaluations = 0;
  const page = {
    evaluate: async () => {
      evaluations += 1;
      if (evaluations === 1) {
        throw new Error('page.evaluate: Execution context was destroyed, most likely because of a navigation');
      }
      return {...base, url:'https://outside.test/landing', textHash:'foreign-document'};
    },
    waitForTimeout: async () => {}
  };
  await assert.rejects(
    () => settlePage(page, {
      maxWaitMs:100,
      intervalMs:1,
      stableSamples:2,
      expectedOrigin:'https://app.test'
    }),
    /authorized scan origin/
  );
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

test('DOM inventory retries a transient same-origin navigation and returns the settled document snapshot', async () => {
  let currentUrl='https://app.test/';
  let reads=0;
  const page={
    url:()=>currentUrl,
    evaluate:async()=>({...base,url:currentUrl}),
    waitForTimeout:async(ms)=>new Promise(resolve=>setTimeout(resolve,ms))
  };
  const result=await withNavigationContextRetry(page,async()=>{
    reads+=1;
    if(reads===1){
      currentUrl='https://app.test/controlled';
      throw new Error('locator.evaluateAll: Execution context was destroyed, most likely because of a navigation');
    }
    return {readUrl:currentUrl};
  },{expectedOrigin:'https://app.test',expectedUrl:'https://app.test/',maxRetries:2});
  assert.equal(reads,2);
  assert.equal(result.value.readUrl,'https://app.test/controlled');
  assert.equal(result.snapshot.url,'https://app.test/controlled');
  assert.equal(result.navigationRetries,1);
});

test('DOM inventory navigation retry still fails closed when the page crosses the authorized origin', async () => {
  let currentUrl='https://app.test/';
  let reads=0;
  const page={
    url:()=>currentUrl,
    evaluate:async()=>({...base,url:currentUrl}),
    waitForTimeout:async(ms)=>new Promise(resolve=>setTimeout(resolve,ms))
  };
  await assert.rejects(
    () => withNavigationContextRetry(page,async()=>{
      reads+=1;
      currentUrl='https://outside.test/landing';
      throw new Error('locator.evaluateAll: Execution context was destroyed, most likely because of a navigation');
    },{expectedOrigin:'https://app.test',expectedUrl:'https://app.test/',maxRetries:2}),
    /authorized scan origin/
  );
  assert.equal(reads,1);
});
