import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { normalizeNavigationOrigins, isNavigationOriginAllowed } from '../src/target-guard.js';

test('browser navigation origin boundary defaults to the target origin and keeps API allowlists separate', () => {
  const origins = normalizeNavigationOrigins({
    targetUrl: 'https://app.example/',
    allowedOrigins: ['https://approved.example', 'https://approved.example/path']
  });

  assert.equal(origins.has('https://app.example'), true);
  assert.equal(origins.has('https://approved.example'), true);
  assert.equal(origins.has('https://evil.example'), false);
  assert.equal(isNavigationOriginAllowed('https://app.example/next', {
    targetUrl: 'https://app.example/'
  }), true);
  assert.equal(isNavigationOriginAllowed('https://approved.example/next', {
    targetUrl: 'https://app.example/',
    allowedOrigins: ['https://approved.example']
  }), true);
  assert.equal(isNavigationOriginAllowed('https://api.example/data', {
    targetUrl: 'https://app.example/',
    allowedOrigins: ['https://api.example']
  }), true);
  assert.equal(isNavigationOriginAllowed('https://evil.example/', {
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
  const allowed = normalizeNavigationOrigins({targetUrl});
  let blocked = null;

  try {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({headless:true});
    const page = await browser.newPage();

    await page.route('**/*', async route => {
      const request = route.request();
      if (request.isNavigationRequest()) {
        let origin = '';
        try { origin = new URL(request.url()).origin; } catch {}
        if (!allowed.has(origin)) {
          blocked = request.url();
          try { await route.abort('blockedbyclient'); } catch {}
          return;
        }
      }
      try { await route.continue(); } catch {}
    });

    await assert.rejects(
      page.goto(targetUrl, {waitUntil:'domcontentloaded',timeout:10000}),
      /ERR_|blocked|aborted|failed/i
    );
    assert.ok(blocked && blocked.includes('/evil'));
    assert.deepEqual(victimHits, []);

    await browser.close();
  } finally {
    target.close();
    attacker.close();
  }
});
