import test from 'node:test';
import assert from 'node:assert/strict';
import { assertBrowserSandboxContext, assertInsecureLocalTlsTarget, buildChromiumLaunchArgs } from '../src/browser-native.js';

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

test('insecure local TLS is rejected for public targets and allowed for literal loopback/private targets', async () => {
  await assert.rejects(
    assertInsecureLocalTlsTarget('https://example.com'),
    /INSECURE_LOCAL_TLS_TARGET_DENIED/
  );
  assert.equal(await assertInsecureLocalTlsTarget('https://127.0.0.1:8443'), true);
  assert.equal(await assertInsecureLocalTlsTarget('https://10.0.0.7:8443'), true);
  assert.equal(await assertInsecureLocalTlsTarget('https://localhost:8443'), true);
});

test('native Chromium launch args cannot enable insecure local TLS without target-bound authorization', () => {
  assert.throws(
    () => buildChromiumLaunchArgs({
      executablePath:'/usr/bin/chromium',
      port:43124,
      profileDir:'/tmp/witness-browser-profile',
      insecureLocalTls:true
    }),
    /INSECURE_LOCAL_TLS_UNAUTHORIZED/
  );
  const args=buildChromiumLaunchArgs({
    executablePath:'/usr/bin/chromium',
    port:43125,
    profileDir:'/tmp/witness-browser-profile',
    insecureLocalTls:true,
    insecureLocalTlsAuthorized:true
  });
  assert.ok(args.includes('--ignore-certificate-errors'));
  assert.ok(args.includes('--allow-insecure-localhost'));
});
