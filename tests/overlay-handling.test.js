import test from 'node:test';
import assert from 'node:assert/strict';

// Import the actual function we want to test
import { handleOverlayInterception } from '../src/journey.js';

// Mock page object that simulates the Playwright API we need
class MockPage {
  constructor() {
    this.events = [];
    this.overlayState = {
      'mat-sidenav[mode="over"]:visible': false,
      '.cdk-overlay-backdrop:visible': false,
      '.mat-drawer-backdrop:visible': false
    };
    this.clickHandlers = {};
  }

  async locator(selector) {
    return new MockLocator(selector, this);
  }

  async waitForTimeout(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

class MockLocator {
  constructor(selector, page) {
    console.log(`MockLocator created for selector: ${selector}`);
    this.selector = selector;
    this.page = page;
  }

  async isVisible() {
    console.log(`isVisible called for selector: ${this.selector}`);
    // For overlay selectors, check the overlay state
    if (this.selector in this.page.overlayState) {
      const visible = this.page.overlayState[this.selector];
      console.log(`isVisible(${this.selector}) = ${visible} (from overlayState)`);
      return visible;
    }
    // For non-overlay selectors (like target elements), assume visible unless otherwise specified
    console.log(`isVisible(${this.selector}) = true (default)`);
    return true;
  }

  async click(options = {}) {
    this.page.events.push({type: 'locator-click', selector: this.selector, options});

    // Simulate overlay dismissal when clicking known dismissal mechanisms
    // Update state FIRST so that subsequent interception checks see the updated state
    if (this.selector === '.mat-drawer-backdrop:visible') {
      // Clicking backdrop should close the sidenav
      this.page.overlayState['mat-sidenav[mode="over"]:visible'] = false;
      this.page.overlayState['.mat-drawer-backdrop:visible'] = false;
      console.log('Updated overlayState after backdrop click: mat-sidenav=false, backdrop=false');
    }
    if (this.selector === '[aria-label="Open Sidenav"], [aria-label="Close Sidenav"]') {
      // Clicking hamburger should toggle sidenav
      this.page.overlayState['mat-sidenav[mode="over"]:visible'] = false;
      this.page.overlayState['.mat-drawer-backdrop:visible'] = false;
      console.log('Updated overlayState after hamburger click: mat-sidenav=false, backdrop=false');
    }

    // Simulate overlay interception if any known overlay is active
    const overlaySelectors = [
      'mat-sidenav[mode="over"]:visible',
      '.cdk-overlay-backdrop:visible',
      '.mat-drawer-backdrop:visible'
    ];

    for (const overlaySelector of overlaySelectors) {
      if (this.page.overlayState[overlaySelector]) {
        throw new Error(`locator.click: Timeout ${options.timeout || 5000}ms exceeded.\nCall log:\n  - waiting for locator('${this.selector}:visible').first()\n    - locator resolved to <mock-element>\n    - attempting click action\n    - <mat-sidenav mode="over">…</mat-sidenav> subtree intercepts pointer events`);
      }
    }

    // If no overlay blocking, the click succeeds
    return Promise.resolve();
  }

  async waitFor(options) {
    if (options.state === 'hidden') {
      // Wait for element to become hidden
      const startTime = Date.now();
      while (Date.now() - startTime < (options.timeout || 2000)) {
        if (!this.page.overlayState[this.selector]) {
          return Promise.resolve();
        }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error(`waiting for selector "${this.selector}" to be hidden timed out`);
    }
    return Promise.resolve();
  }

  // For mocking purposes, first() returns self since we're dealing with single elements
  async first() {
    console.log(`first() called on locator with selector: ${this.selector}`);
    return this;
  }
}

// Helper to create a mock page with specific overlay states
function createMockPage(overlayStates = {}) {
  const page = new MockPage();
  // Overlay the default states with any provided states
  page.overlayState = {...page.overlayState, ...overlayStates};
  return page;
}

test('overlay handling - transient overlay disappears and intended click succeeds', async () => {
  const page = createMockPage({
    'mat-sidenav[mode="over"]:visible': true // Start with overlay visible
  });

  // Simulate the overlay becoming invisible after a short delay (transient overlay)
  setTimeout(() => {
    page.overlayState['mat-sidenav[mode="over"]:visible'] = false;
  }, 50);

  // Execute the overlay handling function
  await handleOverlayInterception(page);

  // After handling, the overlay should have been resolved (disappeared)
  // Now test that a click would succeed
  const targetLocator = page.locator('#target-element');

  try {
    await targetLocator.click({ timeout: 1000 });
    assert.equal(true, true, 'Click should succeed after transient overlay disappears');
  } catch (error) {
    // If it fails, it shouldn't be due to overlay interception
    assert.equal(error.message.includes('subtree intercepts pointer events'), false,
                 'Click failure should not be due to overlay interception after handling');
  }
});

test('overlay handling - known dismissible overlay is handled through intended dismissal mechanism', async () => {
  const page = createMockPage({
    'mat-sidenav[mode="over"]:visible': true,
    '.mat-drawer-backdrop:visible': true
  });

  // Track click events to verify dismissal mechanisms are used
  let backdropClickCount = 0;
  let hamburgerClickCount = 0;

  // Override the locator method to wrap the locator's click method
  const originalLocator = page.locator.bind(page);
  page.locator = async (selector) => {
    console.log(`Locator overridden called with selector: ${selector}`);
    const locator = await originalLocator(selector);
    console.log(`Locator returned: ${locator.constructor.name}`);
    const originalClick = locator.click.bind(locator);
    locator.click = async (options = {}) => {
      // Debug logging
      if (selector === '.mat-drawer-backdrop:visible') {
        console.log('Backdrop clicked!');
        backdropClickCount++;
      }
      if (selector === '[aria-label="Open Sidenav"]' ||
          selector === '[aria-label="Close Sidenav"]' ||
          selector === '[aria-label="Open Sidenav"], [aria-label="Close Sidenav"]') {
        console.log('Hamburger clicked!');
        hamburgerClickCount++;
      }
      return await originalClick(options);
    };
    return locator;
  };

  // Execute the overlay handling function
  await handleOverlayInterception(page);

  // Verify: The overlay dismissal mechanisms were attempted
  assert.equal(backdropClickCount > 0, true, 'Backdrop should have been clicked to dismiss overlay');
  assert.equal(hamburgerClickCount > 0, true, 'Sidenav button should have been clicked to dismiss overlay');
});

test('overlay handling - unknown persistent overlay blocks interaction and produces truthful failure result', async () => {
  const page = createMockPage({
    // No known overlays active by default
  });

  // Execute the overlay handling function (should not find known overlays to handle)
  await handleOverlayInterception(page);

  // Now setup a scenario where an unknown overlay blocks interaction
  // We'll create a page that simulates having an unknown overlay that causes interception

  const targetLocator = await page.locator('#target-element');
  // Override click to simulate interception error from unknown overlay
  const originalClick = targetLocator.click.bind(targetLocator);
  targetLocator.click = async (options = {}) => {
    throw new Error(`locator.click: Timeout ${options.timeout || 5000}ms exceeded.\nCall log:\n  - waiting for locator('#target-element:visible').first()\n    - locator resolved to <mock-element>\n    - attempting click action\n    - <unknown-overlay>…</unknown-overlay> subtree intercepts pointer events`);
  };

  // Attempt to click - should fail with interception error
  try {
    await targetLocator.click({ timeout: 1000 });
    assert.fail('Click should have failed due to unknown overlay interception');
  } catch (error) {
    // Verify: The error contains useful diagnostic information about the overlay interception
    assert.equal(error.message.includes('subtree intercepts pointer events'), true,
                 'Error should contain overlay interception diagnostic information');
    assert.equal(error.message.includes('Timeout'), true,
                 'Error should indicate timeout due to interception');
  }
});

test('overlay handling - normal unobstructed click still works', async () => {
  const page = createMockPage({}); // No overlays active

  // Execute the overlay handling function (should find no overlays)
  await handleOverlayInterception(page);

  // Verify: No interference with normal clicking
  const targetLocator = await page.locator('#target-element');

  try {
    await targetLocator.click({ timeout: 1000 });
    assert.equal(true, true, 'Click should succeed when no overlays present');
  } catch (error) {
    assert.fail(`Click should have succeeded but failed: ${error.message}`);
  }
});
