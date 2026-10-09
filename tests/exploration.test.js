import test from 'node:test';
import assert from 'node:assert/strict';
import { settlePage, classifyAction, selectSafeActions, collectActionInventory } from '../src/exploration.js';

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
  assert.equal(classifyAction('Open', 'a', '/safe/path'), 'safe-candidate');
  const actions = selectSafeActions([
    {tag:'a',href:'javascript:alert(1)',text:'Open',visible:true,disabled:false,locatorIndex:0},
    {tag:'a',href:'/safe',text:'Open',visible:true,disabled:false,locatorIndex:1}
  ], 10);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].href, '/safe');
});


test('action inventory excludes controls hidden by a transparent ancestor', async () => {
  const originalGetComputedStyle = globalThis.getComputedStyle;
  globalThis.getComputedStyle = node => node.computedStyle;

  const makeElement = ({tagName='A', parentElement=null, opacity='1', text='', attrs={}}={}) => ({
    nodeType: 1,
    parentElement,
    tagName,
    id: '',
    textContent: text,
    disabled: false,
    type: '',
    computedStyle: {
      opacity,
      display: 'block',
      visibility: 'visible',
      contentVisibility: 'visible',
      pointerEvents: 'auto'
    },
    getBoundingClientRect: () => ({width:120,height:32}),
    hasAttribute: name => Object.prototype.hasOwnProperty.call(attrs,name) && attrs[name] !== false,
    getAttribute: name => Object.prototype.hasOwnProperty.call(attrs,name) ? attrs[name] : null
  });

  try {
    const transparentWrapper = makeElement({tagName:'DIV',opacity:'0'});
    const hiddenConsent = makeElement({
      parentElement:transparentWrapper,
      text:'Me want it!',
      attrs:{'aria-label':'dismiss cookie message'}
    });
    const visibleAction = makeElement({
      text:'Visible action',
      attrs:{'aria-label':'visible action'}
    });
    const page = {
      locator: () => ({
        evaluateAll: async callback => callback([hiddenConsent,visibleAction])
      })
    };

    const inventory = await collectActionInventory(page);
    assert.equal(inventory[0].visible,false);
    assert.equal(inventory[1].visible,true);
    assert.deepEqual(selectSafeActions(inventory,10).map(action=>action.text),['Visible action']);
  } finally {
    if (originalGetComputedStyle === undefined) delete globalThis.getComputedStyle;
    else globalThis.getComputedStyle = originalGetComputedStyle;
  }
});


test('settlePage waits for opacity-transition signatures to stabilize before continuing', async () => {
  const snapshots = [
    {...base, interactiveCount:12, interactiveHash:'cookie-opacity-1.000'},
    {...base, interactiveCount:12, interactiveHash:'cookie-opacity-0.820'},
    {...base, interactiveCount:12, interactiveHash:'cookie-opacity-0.410'},
    {...base, interactiveCount:11, interactiveHash:'cookie-dismissed'},
    {...base, interactiveCount:11, interactiveHash:'cookie-dismissed'}
  ];
  const page = fakePage(snapshots);
  const out = await settlePage(page,{maxWaitMs:1000,intervalMs:1,stableSamples:2});

  assert.equal(out.settlement.stable,true);
  assert.equal(out.snapshot.interactiveCount,11);
  assert.equal(out.snapshot.interactiveHash,'cookie-dismissed');
  assert.equal(out.settlement.attempts,4);
});
