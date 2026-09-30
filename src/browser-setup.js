import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
let setupPromise = null;

function commandForNpx() {
  return process.platform === 'win32' ? 'npx.cmd' : 'npx';
}

function safeError(error) {
  return String(error?.message || error || 'unknown error').slice(0, 1200);
}

export async function playwrightExecutable(playwright) {
  try {
    if (!playwright?.chromium?.executablePath) return null;
    return playwright.chromium.executablePath();
  } catch {
    return null;
  }
}

export async function playwrightBrowserStatus(playwright) {
  const executablePath = await playwrightExecutable(playwright);
  if (!executablePath) {
    return { packageInstalled: Boolean(playwright), browserReady: false, executablePath: null };
  }
  try {
    await fs.access(executablePath);
    return { packageInstalled: true, browserReady: true, executablePath };
  } catch {
    return { packageInstalled: true, browserReady: false, executablePath };
  }
}

export async function installPlaywrightChromium({ quiet = false } = {}) {
  const args = ['--yes', 'playwright', 'install', 'chromium'];
  const env = { ...process.env };
  try {
    const result = await execFileAsync(commandForNpx(), args, {
      cwd: process.cwd(),
      env,
      timeout: 10 * 60 * 1000,
      maxBuffer: 2 * 1024 * 1024
    });
    if (!quiet) {
      process.stdout.write(result.stdout || '');
      process.stderr.write(result.stderr || '');
    }
    return { ok: true, stdout: result.stdout || '', stderr: result.stderr || '' };
  } catch (error) {
    if (!quiet) {
      process.stderr.write(`WITNESS browser setup: ${safeError(error)}\n`);
    }
    return { ok: false, error: safeError(error) };
  }
}

export async function ensurePlaywrightChromium({ playwright = null, quiet = false, install = true } = {}) {
  if (setupPromise) return setupPromise;
  setupPromise = (async () => {
    let runtime = playwright;
    if (!runtime) {
      try { runtime = await import('playwright'); } catch {}
    }
    if (!runtime) {
      return {
        ok: false,
        packageInstalled: false,
        browserReady: false,
        reason: 'PLAYWRIGHT_NOT_INSTALLED',
        message: 'Playwright package is not installed. Run npm install first.'
      };
    }

    let status = await playwrightBrowserStatus(runtime);
    if (status.browserReady) return { ok: true, ...status, installedNow: false };
    if (!install || process.env.WITNESS_AUTO_INSTALL_BROWSER === '0') {
      return { ok: false, ...status, reason: 'CHROMIUM_NOT_INSTALLED', installedNow: false };
    }

    const installResult = await installPlaywrightChromium({ quiet });
    status = await playwrightBrowserStatus(runtime);
    if (status.browserReady) {
      return { ok: true, ...status, installedNow: Boolean(installResult.ok) };
    }
    return {
      ok: false,
      ...status,
      reason: 'CHROMIUM_INSTALL_FAILED',
      error: installResult.error || 'Playwright Chromium executable is still unavailable.'
    };
  })();
  try {
    return await setupPromise;
  } finally {
    setupPromise = null;
  }
}

export async function setupBrowser({ quiet = false, install = true } = {}) {
  const result = await ensurePlaywrightChromium({ quiet, install });
  const native = await (async () => {
    try {
      const { systemChromiumAvailable } = await import('./browser-native.js');
      return await systemChromiumAvailable();
    } catch {
      return { available: false, path: null };
    }
  })();
  return {
    schema: 'witness-browser-setup.v1',
    playwright: result,
    nativeChromium: {
      installed: Boolean(native.available),
      path: native.path || null
    },
    selectedRuntime: result.browserReady ? 'playwright' : (native.available ? 'native-cdp' : 'unavailable'),
    nextStep: result.browserReady ? 'READY' : native.available ? 'READY_WITH_NATIVE_FALLBACK' : 'INSTALL_BROWSER_RUNTIME'
  };
}