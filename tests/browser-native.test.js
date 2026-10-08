import test from 'node:test';
import assert from 'node:assert/strict';
import { assertBrowserSandboxContext, buildChromiumLaunchArgs } from '../src/browser-native.js';

test('native Chromium launch keeps the Chromium sandbox enabled', () => {
  const args=buildChromiumLaunchArgs({
    executablePath:'/usr/bin/chromium',
    port:43123,
    profileDir:'/tmp/witness-browser-profile',
    headless:true,
    insecureLocalTls:false
  });
  assert.ok(!args.includes('--no-sandbox'));
  assert.ok(!args.includes('--disable-setuid-sandbox'));
  assert.ok(!args.includes('--disable-namespace-sandbox'));
  assert.ok(!args.includes('--disable-seccomp-filter-sandbox'));
  assert.ok(!args.includes('--no-proxy-server'));
  assert.ok(args.includes('--headless=new'));
});

test('root Linux browser contexts fail closed instead of requiring --no-sandbox', () => {
  assert.throws(
    () => assertBrowserSandboxContext({platform:'linux',getuid:()=>0}),
    /BROWSER_SANDBOX_REQUIRED/
  );
  assert.equal(
    assertBrowserSandboxContext({platform:'linux',getuid:()=>1000}),
    true
  );
  assert.equal(
    assertBrowserSandboxContext({platform:'win32',getuid:()=>0}),
    true
  );
});
