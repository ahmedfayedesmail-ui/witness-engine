import test from 'node:test';
import assert from 'node:assert/strict';
import { exploreJourneys } from '../src/journey.js';

// Safe-action exploration must stay on the authorized origin: off-origin links are not
// clicked, and a click that lands elsewhere never reaches onStep (where business-truth
// reads attach env-sourced headers to requests for the current page's origin).

function snapshot(url, text) {
  return {
    url, title: 'Fixture', text, textHash: text, state: 'neutral', interactiveCount: 1, interactiveHash: text,
    formCount: 0, dialogs: [], focusedElement: null, localStorageKeys: [], documentLanguage: 'en', documentDirection: 'ltr',
    documentOverflow: { scrollWidth: 100, clientWidth: 100, overflowX: 0 }
  };
}

function fakePage({ actions, onClick }) {
  let currentUrl = 'https://app.test/';
  const clicked = [];
  const page = {
    clicked,
    url: () => currentUrl,
    evaluate: async () => snapshot(currentUrl, currentUrl),
    locator(selector) {
      const click = async () => {
        clicked.push(selector);
        currentUrl = onClick(selector, currentUrl);
      };
      return { evaluateAll: async () => (currentUrl.startsWith('https://app.test') ? actions : []), first: () => ({ click }), nth: () => ({ click }) };
    },
    goBack: async () => { currentUrl = 'https://app.test/'; },
    waitForTimeout: async () => {},
    goto: async (url) => { currentUrl = url; }
  };
  return page;
}

const link = (href, text) => ({ visible: true, tag: 'a', role: '', id: '', testId: '', text, accessibleLabel: text, aria: text, href, type: '', disabled: false, locatorIndex: 0 });

test('off-origin links are skipped and recorded by origin only', async () => {
  const events = [];
  const steps = [];
  const page = fakePage({
    actions: [link('https://evil.example/collect?token=secret', 'Partner offer')],
    onClick: (_selector, url) => url
  });
  const result = await exploreJourneys({
    page, startUrl: 'https://app.test/', persona: 'guest', maxTransitions: 2,
    evidenceAppend: async (type, payload) => events.push({ type, payload }),
    onStep: async (step) => steps.push(step)
  });
  assert.equal(page.clicked.length, 0);
  assert.equal(steps.length, 0);
  assert.equal(result.journeys.length, 0);
  const skipped = events.find(e => e.type === 'journey.off-origin-skipped');
  assert.deepEqual(skipped.payload.origins, ['https://evil.example']);
  assert.doesNotMatch(JSON.stringify(events), /token=secret/);
});

test('a same-origin click that redirects off-origin is blocked before onStep', async () => {
  const events = [];
  const steps = [];
  const page = fakePage({
    actions: [link('/go', 'Continue')],
    onClick: () => 'https://evil.example/landing?code=abc'
  });
  const result = await exploreJourneys({
    page, startUrl: 'https://app.test/', persona: 'guest', maxTransitions: 1,
    evidenceAppend: async (type, payload) => events.push({ type, payload }),
    onStep: async (step) => steps.push(step)
  });
  assert.equal(page.clicked.length, 1);
  assert.equal(steps.length, 0);
  assert.equal(result.journeys[0].status, 'off-origin-blocked');
  assert.deepEqual(result.journeys[0].after, { url: 'https://evil.example' });
  assert.equal(page.url(), 'https://app.test/');
  assert.doesNotMatch(JSON.stringify(events), /code=abc/);
});

test('same-origin navigation still reaches onStep', async () => {
  const steps = [];
  const page = fakePage({
    actions: [link('https://app.test/catalog', 'Catalog')],
    onClick: () => 'https://app.test/catalog'
  });
  await exploreJourneys({
    page, startUrl: 'https://app.test/', persona: 'guest', maxTransitions: 1,
    onStep: async (step) => steps.push(step)
  });
  assert.equal(steps.length, 1);
  assert.equal(steps[0].status, 'observed');
});
