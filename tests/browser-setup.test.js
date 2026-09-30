import test from 'node:test';
import assert from 'node:assert/strict';
import { playwrightBrowserStatus } from '../src/browser-setup.js';

test('playwright browser status reports missing runtime without throwing', async () => {
  const status = await playwrightBrowserStatus(null);
  assert.deepEqual(status, { packageInstalled: false, browserReady: false, executablePath: null });
});

test('browser setup module exposes a deterministic runtime status contract', async () => {
  const { setupBrowser } = await import('../src/browser-setup.js');
  const result = await setupBrowser({ install: false, quiet: true });
  assert.equal(result.schema, 'witness-browser-setup.v1');
  assert.ok(['playwright', 'native-cdp', 'unavailable'].includes(result.selectedRuntime));
  assert.ok(['READY', 'READY_WITH_NATIVE_FALLBACK', 'INSTALL_BROWSER_RUNTIME'].includes(result.nextStep));
});