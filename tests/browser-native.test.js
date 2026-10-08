import test from 'node:test';
import assert from 'node:assert/strict';
import { assertBrowserSandboxContext, buildChromiumLaunchArgs, checkNativeClickActionability } from '../src/browser-native.js';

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


test('native click actionability rejects detached, hidden, disabled and obscured targets', () => {
  assert.deepEqual(checkNativeClickActionability({connected:false,width:100,height:40,display:'block',visibility:'visible',pointerEvents:'auto'}),{ok:false,reason:'target-detached'});
  assert.deepEqual(checkNativeClickActionability({connected:true,width:0,height:40,display:'block',visibility:'visible',pointerEvents:'auto'}),{ok:false,reason:'target-not-actionable'});
  assert.deepEqual(checkNativeClickActionability({connected:true,width:100,height:40,display:'block',visibility:'visible',pointerEvents:'auto',disabled:true}),{ok:false,reason:'target-disabled'});
  assert.deepEqual(checkNativeClickActionability({connected:true,width:100,height:40,display:'block',visibility:'visible',pointerEvents:'auto',obscured:true}),{ok:false,reason:'target-obscured'});
  assert.deepEqual(checkNativeClickActionability({connected:true,width:100,height:40,display:'block',visibility:'visible',pointerEvents:'auto'}),{ok:true});
});

test('native click checks obscuring after scrolling the target into view', async () => {
  const { default: fs } = await import('node:fs/promises');
  const source = await fs.readFile(new URL('../src/browser-native.js', import.meta.url), 'utf8');
  const scrollIndex = source.indexOf('el.scrollIntoView({block:\'center\',inline:\'center\'});');
  const hitTestIndex = source.indexOf('document.elementFromPoint(centerX,centerY)');
  assert.ok(scrollIndex >= 0);
  assert.ok(hitTestIndex > scrollIndex);
});
