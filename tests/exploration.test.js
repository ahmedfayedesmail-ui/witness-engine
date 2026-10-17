import test from 'node:test';
import assert from 'node:assert/strict';
import { settlePage, classifyAction, selectSafeActions, collectActionInventory, withNavigationContextRetry, snapshotPage } from '../src/exploration.js';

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


test('safe exploration recognizes generic accessible UI-control names and read-only detail controls', () => {
  assert.equal(classifyAction('Open Sidenav', 'button'), 'safe-candidate');
  assert.equal(classifyAction('Open search', 'button'), 'safe-candidate');
  assert.equal(classifyAction('Show/hide account menu', 'button'), 'safe-candidate');
  assert.equal(classifyAction('Click for more information about the product', 'button'), 'safe-candidate');

  // Negative signals continue to veto a safe-looking accessible name.
  assert.equal(classifyAction('Continue to checkout', 'button'), 'blocked-destructive');
  assert.equal(classifyAction('Open search and purchase now', 'button'), 'blocked-destructive');
  assert.equal(classifyAction('Open verification code menu', 'button'), 'blocked-human-gate');
});

test('safe-action selection evaluates accessible names and visible labels as separate aliases', () => {
  const actions = selectSafeActions([
    {tag:'button',aria:'Open Sidenav',text:'menu',visible:true,disabled:false,locatorIndex:0},
    {tag:'button',aria:'Open search',text:'search',visible:true,disabled:false,locatorIndex:1},
    {tag:'button',aria:'Show/hide account menu',text:'menu',visible:true,disabled:false,locatorIndex:2},
    {tag:'button',role:'button',aria:'Click for more information about the product',text:'Apple Juice',visible:true,disabled:false,locatorIndex:3},
    {tag:'button',aria:'ADD_BASKET',text:'Add to Basket',visible:true,disabled:false,locatorIndex:4},
    {tag:'button',aria:'Continue',text:'Checkout',visible:true,disabled:false,locatorIndex:5}
  ], 10);

  assert.deepEqual(actions.map(action=>action.locatorIndex),[0,1,2,3]);
  assert.equal(actions.some(action=>action.locatorIndex===4),false);
  assert.equal(actions.some(action=>action.locatorIndex===5),false);
  assert.deepEqual(actions.map(action=>action.kind),['safe-candidate','safe-candidate','safe-candidate','safe-candidate']);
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


async function snapshotWithDialogFixture({role='dialog', modal=true}={}) {
  const descriptors = new Map();
  const setGlobal = (name, value) => {
    descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {configurable:true, enumerable:true, writable:true, value});
  };
  const restore = () => {
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  };

  const title = {innerText:'Apple Juice', textContent:'Apple Juice'};
  const subtitle = {innerText:'Product details', textContent:'Product details'};
  const root = {
    nodeType:1, tagName:'HTML', parentElement:null, scrollWidth:1280, clientWidth:1280, lang:'en', dir:'ltr',
    getAttribute(name) { return ({lang:'en',dir:'ltr'})[name] ?? null; },
    hasAttribute() { return false; }
  };
  const dialog = {
    nodeType:1, tagName:'DIV', parentElement:root,
    innerText:'Apple Juice\n  Product details', textContent:'Apple Juice\n  Product details',
    getAttribute(name) {
      return ({
        role,
        'aria-labelledby':'dialog-title dialog-subtitle',
        'aria-modal':modal?'true':null
      })[name] ?? null;
    },
    hasAttribute() { return false; },
    getBoundingClientRect() { return {width:640,height:480}; }
  };
  setGlobal('document', {
    body:{innerText:'Storefront'},
    documentElement:root,
    activeElement:null,
    querySelectorAll(selector) {
      return selector.includes(`[role="${role}"]`) || (modal && selector.includes('[aria-modal="true"]')) ? [dialog] : [];
    },
    getElementById(id) {
      return ({'dialog-title':title,'dialog-subtitle':subtitle})[id] || null;
    }
  });
  setGlobal('getComputedStyle', () => ({
    display:'block', visibility:'visible', contentVisibility:'visible', opacity:'1',
    pointerEvents:'auto', direction:'ltr'
  }));
  setGlobal('location', {href:'https://app.test/'});
  setGlobal('innerWidth',1280);
  setGlobal('innerHeight',720);
  try {
    return await snapshotPage({evaluate: callback => callback()});
  } finally {
    restore();
  }
}

test('snapshotPage resolves whitespace-separated dialog labels and normalizes dialog text', async () => {
  const snapshot = await snapshotWithDialogFixture();
  assert.equal(snapshot.dialogs.length, 1);
  assert.equal(snapshot.dialogs[0].label, 'Apple Juice Product details');
  assert.equal(snapshot.dialogs[0].text, 'Apple Juice Product details');
});

test('snapshotPage observes semantic alert dialogs without aria-modal', async () => {
  const snapshot = await snapshotWithDialogFixture({role:'alertdialog',modal:false});
  assert.equal(snapshot.dialogs.length, 1);
  assert.equal(snapshot.dialogs[0].role, 'alertdialog');
});
