import test from 'node:test';
import assert from 'node:assert/strict';
import { exploreJourneys } from '../src/journey.js';
import { createObservationSequenceAllocator } from '../src/observation-metadata.js';

function fakePage({ navigation = false } = {}) {
  const origin = 'https://app.test/';
  const destination = 'https://app.test/catalog';
  const action = navigation
    ? { visible: true, tag: 'a', role: '', id: '', testId: '', text: 'Catalog', accessibleLabel: 'Catalog', aria: 'Catalog', href: destination, type: '', disabled: false, locatorIndex: 0 }
    : { visible: true, tag: 'button', role: '', id: '', testId: '', text: 'Open menu', accessibleLabel: 'Open menu', aria: 'Open menu', href: '', type: '', disabled: false, locatorIndex: 0 };
  let currentUrl = origin;
  let state = 0;
  let inventoryReads = 0;
  const page = {
    url: () => currentUrl,
    evaluate: async () => ({
      url: currentUrl,
      title: 'Fixture app',
      text: state ? 'Catalog or menu is now open' : 'Home page',
      textHash: state ? 'state-1' : 'state-0',
      state: 'neutral',
      interactiveCount: 1,
      interactiveHash: String(state),
      formCount: 0,
      dialogs: [],
      focusedElement: null,
      localStorageKeys: [],
      documentLanguage: 'en',
      documentDirection: 'ltr',
      documentOverflow: { scrollWidth: 100, clientWidth: 100, overflowX: 0 }
    }),
    locator(selector) {
      return {
        evaluateAll: async () => {
          inventoryReads += 1;
          // For a navigation action, the second inventory is used by the re-entry
          // probe after returning to the origin. All later inventories are empty.
          return inventoryReads <= (navigation ? 2 : 1) ? [action] : [];
        },
        first: () => ({
          click: async () => {
            currentUrl = navigation ? destination : currentUrl;
            state += 1;
          }
        }),
        nth: () => ({
          click: async () => {
            currentUrl = destination;
            state += 1;
          }
        })
      };
    },
    goBack: async () => {
      currentUrl = origin;
      state += 1;
    },
    waitForTimeout: async () => {},
    goto: async (url) => { currentUrl = url; state += 1; }
  };
  return page;
}

function assertObservationMetadata(transition) {
  assert.equal(typeof transition.observedAt, 'string');
  assert.equal(new Date(transition.observedAt).toISOString(), transition.observedAt);
  assert.ok(Number.isSafeInteger(transition.observedSequence));
  assert.ok(transition.observedSequence >= 0);
}

test('journey transitions receive observation timestamp and sequence after post-action observation', async () => {
  const nextObservedSequence = createObservationSequenceAllocator();
  const captured = [];
  const result = await exploreJourneys({
    page: fakePage(),
    startUrl: 'https://app.test/',
    persona: 'customer',
    maxTransitions: 2,
    nextObservedSequence,
    onStep: async ({ transition }) => captured.push(transition)
  });

  assert.equal(result.journeys.length, 1);
  assert.equal(captured.length, 1);
  assertObservationMetadata(result.journeys[0]);
  assert.equal(result.journeys[0].observedSequence, 0);
  assert.equal(captured[0].observedSequence, 0);
  assert.ok(result.journeys[0].after.textHash !== result.journeys[0].before.textHash);
});

test('re-entry probes also receive observation metadata from the same per-persona sequence', async () => {
  const nextObservedSequence = createObservationSequenceAllocator();
  const result = await exploreJourneys({
    page: fakePage({ navigation: true }),
    startUrl: 'https://app.test/',
    persona: 'customer',
    maxTransitions: 2,
    nextObservedSequence
  });

  const normal = result.journeys.find((transition) => transition.type !== 'reentry-probe');
  const reentry = result.journeys.find((transition) => transition.type === 'reentry-probe');
  assert.ok(normal);
  assert.ok(reentry);
  assertObservationMetadata(normal);
  assertObservationMetadata(reentry);
  assert.equal(normal.observedSequence, 0);
  assert.equal(reentry.observedSequence, 1);
  assert.equal(reentry.origin, 'https://app.test/');
  assert.equal(reentry.destination, 'https://app.test/catalog');
});
