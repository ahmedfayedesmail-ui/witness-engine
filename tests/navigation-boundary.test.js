import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { navigationOriginAllowed, installNavigationBoundary } from '../src/navigation-boundary.js';

test('browser navigation origin boundary defaults to the target origin and keeps API allowlists separate', () => {
  assert.equal(navigationOriginAllowed('https://app.example/next', {
    targetUrl: 'https://app.example/'
  }), true);
  assert.equal(navigationOriginAllowed('https://approved.example/next', {
    targetUrl: 'https://app.example/',
    allowedOrigins: ['https://approved.example/path']
  }), true);
  assert.equal(navigationOriginAllowed('https://api.example/data', {
    targetUrl: 'https://app.example/',
    allowedOrigins: ['https://api.example']
  }), true);
  assert.equal(navigationOriginAllowed('https://evil.example/', {
    targetUrl: 'https://app.example/',
    allowedOrigins: ['https://api.example']
  }), false);
});
test('browser navigation guard blocks a cross-origin HTTP redirect before the destination document executes', async () => {
  const victimHits = [];
  const attacker = http.createServer((req, res) => {
    victimHits.push(req.url);
    res.writeHead(200, {'content-type':'text/html'});
    res.end('<!doctype html><title>Blocked Destination</title><script>window.__executed=true</script>');
  });
  const target = http.createServer((req, res) => {
    if (req.url === '/') {
      const port = attacker.address().port;
      res.writeHead(302, {location:'http://127.0.0.1:' + port + '/evil'});
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve, reject) => attacker.listen(0, '127.0.0.1', resolve).once('error', reject));
  await new Promise((resolve, reject) => target.listen(0, '127.0.0.1', resolve).once('error', reject));

  const targetUrl = 'http://127.0.0.1:' + target.address().port + '/';
  let blocked = null;

  try {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({headless:true});
    const page = await browser.newPage();
    page.on('request', request => console.log('DIAG', JSON.stringify({url:request.url(),resourceType:request.resourceType(),isNavigation:request.isNavigationRequest()})));

    await installNavigationBoundary(page, {
      targetUrl,
      onBlocked: async block => { blocked = block.url; }
    });

    await page.goto(targetUrl, {waitUntil:'domcontentloaded',timeout:10000});
    assert.ok(blocked && blocked.includes('/evil'));
    assert.deepEqual(victimHits, []);
    assert.equal(page.url(), targetUrl);

    await browser.close();
  } finally {
    target.close();
    attacker.close();
  }
});
