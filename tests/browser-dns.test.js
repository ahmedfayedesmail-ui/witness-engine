import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChromiumHostResolverRules, chromiumDnsLaunchArgs } from '../src/browser-dns.js';
import { installNavigationBoundary } from '../src/navigation-boundary.js';

test('Chromium resolver rules pin an authorized public hostname to its resolved address', async () => {
  const rules=await buildChromiumHostResolverRules(
    ['https://api.example.test/'],
    {lookup:async()=>[{address:'93.184.216.34',family:4}]}
  );
  assert.equal(rules,'MAP api.example.test 93.184.216.34');
  assert.deepEqual(
    chromiumDnsLaunchArgs(rules),
    [
      '--host-resolver-rules=MAP api.example.test 93.184.216.34',
      '--host-resolver-retry-attempts=0'
    ]
  );
});

test('Chromium resolver rules format IPv6 addresses without changing the URL hostname', async () => {
  const rules=await buildChromiumHostResolverRules(
    ['https://v6.example.test/'],
    {lookup:async()=>[{address:'2001:db8::42',family:6}]}
  );
  assert.equal(rules,'MAP v6.example.test [2001:db8::42]');
});

test('Chromium resolver pinning fails closed on restricted addresses for public targets', async () => {
  await assert.rejects(
    buildChromiumHostResolverRules(
      ['https://public.example.test/'],
      {lookup:async()=>[{address:'127.0.0.1',family:4}]}
    ),
    /BROWSER_DNS_PRIVATE_ADDRESS/
  );
});

test('Chromium resolver pinning fails closed when DNS is unavailable', async () => {
  await assert.rejects(
    buildChromiumHostResolverRules(
      ['https://public.example.test/'],
      {lookup:async()=>{throw new Error('resolver unavailable');}}
    ),
    /BROWSER_DNS_RESOLUTION_FAILED/
  );
});


test('Chromium resolver pinning canonicalizes IDN hostnames and de-duplicates equivalent origins', async () => {
  const lookups=[];
  const rules=await buildChromiumHostResolverRules(
    [
      'https://BÜCHER.example.test:443/path',
      'https://xn--bcher-kva.example.test/other'
    ],
    {
      lookup:async hostname => {
        lookups.push(hostname);
        return [{address:'93.184.216.34',family:4}];
      }
    }
  );

  assert.equal(lookups.length,1);
  assert.equal(lookups[0],'xn--bcher-kva.example.test');
  assert.equal(rules,'MAP xn--bcher-kva.example.test 93.184.216.34');
});

test('Chromium resolver pinning rejects malformed origin forms instead of treating them as relative input', async () => {
  await assert.rejects(
    buildChromiumHostResolverRules(['://not-a-url'], {lookup:async()=>[{address:'93.184.216.34',family:4}]}),
    /BROWSER_DNS_TARGET_INVALID/
  );
});


test('Chromium actually uses pinned host resolver mappings at runtime', async () => {
  const { createServer } = await import('node:http');
  const server = createServer((req,res) => {
    assert.equal(req.headers.host, 'pinned-runtime.example.test:' + server.address().port);
    res.writeHead(200, {'content-type':'text/html'});
    res.end('<!doctype html><title>pinned</title><p id="ok">resolver-pin-ok</p>');
  });

  await new Promise((resolve,reject) => server.listen(0,'127.0.0.1',resolve).once('error',reject));
  const port = server.address().port;
  const targetUrl = 'http://pinned-runtime.example.test:' + port + '/';

  try {
    const { chromium } = await import('playwright');
    const rules = await buildChromiumHostResolverRules(
      [targetUrl],
      {allowPrivate:true,lookup:async()=>[{address:'127.0.0.1',family:4}]}
    );
    const browser = await chromium.launch({
      headless:true,
      args:chromiumDnsLaunchArgs(rules)
    });
    const context = await browser.newContext({serviceWorkers:'block'});
    const page = await context.newPage();

    const boundary=await installNavigationBoundary({
      page,
      context,
      targetUrl
    });

    await page.goto(targetUrl,{waitUntil:'domcontentloaded',timeout:10000});
    assert.equal(await page.locator('#ok').textContent(),'resolver-pin-ok');

    await boundary.dispose();
    await page.close();
    await browser.close();
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
