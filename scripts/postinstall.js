import { setupBrowser } from '../src/browser-setup.js';

if (process.env.WITNESS_SKIP_BROWSER_SETUP === '1') {
  console.log('WITNESS: browser setup skipped (WITNESS_SKIP_BROWSER_SETUP=1).');
  process.exit(0);
}

const result = await setupBrowser({ quiet: true, install: true });
if (result.selectedRuntime === 'playwright') {
  console.log(`WITNESS: Chromium ready via Playwright at ${result.playwright.executablePath}.`);
  process.exit(0);
}
if (result.selectedRuntime === 'native-cdp') {
  console.log(`WITNESS: Playwright Chromium unavailable; system Chromium fallback detected at ${result.nativeChromium.path}.`);
  process.exit(0);
}
console.warn('WITNESS: Browser runtime is not ready. Run `npx witness setup` when network/browser installation is available.');
process.exit(0);