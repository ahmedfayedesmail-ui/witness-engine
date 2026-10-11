import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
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

  let browser = null;
  let context = null;
  try {
    const { chromium } = await import('playwright');
    browser = await chromium.launch({headless:true});
    context = await browser.newContext();
    const page = await context.newPage();

    await installNavigationBoundary({page,context,
      targetUrl,
      onBlocked: async block => { blocked = block.url; }
    });

    await assert.rejects(
      page.goto(targetUrl, {waitUntil:'domcontentloaded',timeout:10000}),
      /ERR_BLOCKED_BY_CLIENT|blocked/i
    );
    assert.ok(blocked && blocked.includes('/evil'));
    assert.deepEqual(victimHits, []);

  } finally {
    try { await context?.close(); } catch {}
    try { await browser?.close(); } catch {}
    target.close();
    attacker.close();
  }
});


test('browser navigation boundary preserves same-origin redirects', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(302, {location:'/final'});
      res.end();
      return;
    }
    if (req.url === '/final') {
      res.writeHead(200, {'content-type':'text/html'});
      res.end('<!doctype html><title>Final</title><p id="ok">same-origin</p>');
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const targetUrl = 'http://127.0.0.1:' + server.address().port + '/';

  try {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({headless:true});
    const context = await browser.newContext();
    const page = await context.newPage();
    await installNavigationBoundary({page, context, targetUrl});

    await page.goto(targetUrl, {waitUntil:'domcontentloaded',timeout:10000});
    assert.equal(page.url(), targetUrl.replace(/\/$/,'') + '/final');
    assert.equal(await page.locator('#ok').textContent(), 'same-origin');

    await context.close();
    await browser.close();
  } finally {
    server.close();
  }
});


test('browser navigation boundary does not replay an allowed document request', async () => {
  let hits = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/') hits += 1;
    res.writeHead(200, {'content-type':'text/html'});
    res.end('<!doctype html><title>Single request</title>');
  });

  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const targetUrl = 'http://127.0.0.1:' + server.address().port + '/';

  try {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({headless:true});
    const context = await browser.newContext();
    const page = await context.newPage();
    await installNavigationBoundary({page, context, targetUrl});

    await page.goto(targetUrl, {waitUntil:'domcontentloaded',timeout:10000});
    assert.equal(hits, 1);

    await context.close();
    await browser.close();
  } finally {
    server.close();
  }
});


test('browser navigation boundary blocks a direct cross-origin document request', async () => {
  const victimHits = [];
  const target = http.createServer((req, res) => {
    if (req.url === '/') {
      const port = new URL(req.headers['x-attacker-url']).port;
      res.writeHead(302, {location:'http://127.0.0.1:' + port + '/unused'});
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  const attacker = http.createServer((req, res) => {
    victimHits.push(req.url);
    res.writeHead(200, {'content-type':'text/html'});
    res.end('<!doctype html><title>Unexpected</title>');
  });

  await new Promise((resolve, reject) => attacker.listen(0, '127.0.0.1', resolve).once('error', reject));
  await new Promise((resolve, reject) => target.listen(0, '127.0.0.1', resolve).once('error', reject));

  const attackerPort = attacker.address().port;
  const targetUrl = 'http://127.0.0.1:' + target.address().port + '/';

  try {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({headless:true});
    const context = await browser.newContext();
    const page = await context.newPage();

    let blocked = null;
    await installNavigationBoundary({
      page,
      context,
      targetUrl,
      onBlocked: async block => { blocked = block; }
    });

    const directExternalUrl = 'http://127.0.0.1:' + attackerPort + '/direct';
    await assert.rejects(
      page.goto(directExternalUrl, {waitUntil:'domcontentloaded',timeout:10000}),
      /ERR_BLOCKED_BY_CLIENT|blocked/i
    );
    assert.equal(blocked?.reason,'navigation-origin-not-allowed');
    assert.equal(blocked?.origin,'http://127.0.0.1:' + attackerPort);
    assert.deepEqual(victimHits, []);

    await context.close();
    await browser.close();
  } finally {
    target.close();
    attacker.close();
  }
});

test('browser network boundary blocks cross-origin fetch before the destination receives the request', async () => {
  const victimHits = [];
  const attacker = http.createServer((req, res) => {
    victimHits.push(req.url);
    res.writeHead(204);
    res.end();
  });
  const target = http.createServer((req, res) => {
    res.writeHead(200, {'content-type':'text/html'});
    res.end('<!doctype html><title>Target</title>');
  });

  await new Promise((resolve, reject) => attacker.listen(0, '127.0.0.1', resolve).once('error', reject));
  await new Promise((resolve, reject) => target.listen(0, '127.0.0.1', resolve).once('error', reject));

  const attackerUrl = 'http://127.0.0.1:' + attacker.address().port + '/exfil';
  const targetUrl = 'http://127.0.0.1:' + target.address().port + '/';
  let blocks = [];

  let browser = null;
  let context = null;
  try {
    const { chromium } = await import('playwright');
    browser = await chromium.launch({headless:true});
    context = await browser.newContext({serviceWorkers:'block'});
    const page = await context.newPage();

    await installNavigationBoundary({
      page,
      context,
      targetUrl,
      onBlocked: async block => { blocks.push(block); }
    });

    await page.goto(targetUrl, {waitUntil:'domcontentloaded',timeout:10000});
    await page.evaluate(url => fetch(url, {mode:'no-cors'}).catch(() => {}), attackerUrl);
    await page.waitForTimeout(300);

    assert.equal(victimHits.length, 0);
    assert.equal(blocks.at(-1)?.reason, 'network-origin-not-allowed');
    assert.equal(blocks.at(-1)?.resourceType, 'fetch');

    await context.close();
    await browser.close();
  } finally {
    target.close();
    attacker.close();
  }
});


test('browser network boundary preserves same-origin fetches and explicit network allowlists', async () => {
  const targetHits = [];
  const attackerHits = [];
  const attacker = http.createServer((req, res) => {
    attackerHits.push(req.url);
    res.writeHead(204);
    res.end();
  });
  const target = http.createServer((req, res) => {
    targetHits.push(req.url);
    res.writeHead(200, {'content-type':'text/plain'});
    res.end('ok');
  });

  await new Promise((resolve, reject) => attacker.listen(0, '127.0.0.1', resolve).once('error', reject));
  await new Promise((resolve, reject) => target.listen(0, '127.0.0.1', resolve).once('error', reject));

  const targetUrl = 'http://127.0.0.1:' + target.address().port + '/';
  const attackerUrl = 'http://127.0.0.1:' + attacker.address().port + '/allowed';
  let blocks = [];

  try {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({headless:true});
    const context = await browser.newContext({serviceWorkers:'block'});
    const page = await context.newPage();

    await installNavigationBoundary({
      page,
      context,
      targetUrl,
      allowedNetworkOrigins: [attackerUrl],
      onBlocked: async block => { blocks.push(block); }
    });

    await page.goto(targetUrl, {waitUntil:'domcontentloaded',timeout:10000});
    const sameOriginResponse = await page.evaluate(() => fetch('/same-origin').then(r => r.status));
    assert.equal(sameOriginResponse, 200);

    const crossOriginResponse = await page.evaluate(url => fetch(url, {mode:'no-cors'}).then(() => 'sent'), attackerUrl);
    assert.equal(crossOriginResponse, 'sent');
    await page.waitForTimeout(300);

    assert.ok(targetHits.includes('/same-origin'));
    assert.ok(attackerHits.includes('/allowed'));
    assert.equal(blocks.length, 0);

    await context.close();
    await browser.close();
  } finally {
    target.close();
    attacker.close();
  }
});


test('browser network boundary blocks cross-origin WebSocket connections before the server receives them', async () => {
  const victimConnections = [];
  const attacker = http.createServer();
  attacker.on('upgrade', req => {
    victimConnections.push(req.url);
    req.socket.destroy();
  });
  const target = http.createServer((req, res) => {
    res.writeHead(200, {'content-type':'text/html'});
    res.end('<!doctype html><title>Target</title>');
  });

  await new Promise((resolve, reject) => attacker.listen(0, '127.0.0.1', resolve).once('error', reject));
  await new Promise((resolve, reject) => target.listen(0, '127.0.0.1', resolve).once('error', reject));

  const targetUrl = 'http://127.0.0.1:' + target.address().port + '/';
  const websocketUrl = 'ws://127.0.0.1:' + attacker.address().port + '/socket';
  let blocks = [];

  try {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({headless:true});
    const context = await browser.newContext({serviceWorkers:'block'});
    const page = await context.newPage();

    await installNavigationBoundary({
      page,
      context,
      targetUrl,
      onBlocked: async block => { blocks.push(block); }
    });

    await page.goto(targetUrl, {waitUntil:'domcontentloaded',timeout:10000});
    await page.evaluate(url => { const ws = new WebSocket(url); ws.addEventListener('error', () => {}); }, websocketUrl);
    await page.waitForTimeout(300);

    assert.deepEqual(victimConnections, []);
    assert.equal(blocks.at(-1)?.reason, 'network-origin-not-allowed');
    assert.equal(blocks.at(-1)?.resourceType, 'websocket');

    await context.close();
    await browser.close();
  } finally {
    target.close();
    attacker.close();
  }
});


test('browser network boundary preserves a same-origin WebSocket endpoint', {timeout: 20000}, async () => {
  const connections = [];
  const sockets = new Set();
  let resolveConnection;
  const connectionSeen = new Promise(resolve => { resolveConnection = resolve; });
  const server = http.createServer((req, res) => {
    res.writeHead(200, {'content-type':'text/html'});
    res.end('<!doctype html><title>ws</title>');
  });
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) { socket.destroy(); return; }
    connections.push(req.url);
    resolveConnection(req.url);
    const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    socket.end();
  });

  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const targetUrl = 'http://127.0.0.1:' + server.address().port + '/';
  const wsUrl = 'ws://127.0.0.1:' + server.address().port + '/socket';
  let browser;
  let context;

  try {
    const { chromium } = await import('playwright');
    browser = await chromium.launch({headless:true, timeout:10000});
    context = await browser.newContext({serviceWorkers:'block'});
    const page = await context.newPage();
    let blocked = null;
    await installNavigationBoundary({page, context, targetUrl, onBlocked: async block => { blocked = block; }});

    await page.goto(targetUrl, {waitUntil:'domcontentloaded',timeout:5000});
    await Promise.race([
      page.evaluate(url => {
        const ws = new WebSocket(url);
        ws.addEventListener('error', () => {});
      }, wsUrl),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out creating same-origin WebSocket request.')), 5000))
    ]);

    let waitTimer;
    const connectedPath = await Promise.race([
      connectionSeen,
      new Promise(resolve => { waitTimer = setTimeout(() => resolve(null), 5000); })
    ]).finally(() => clearTimeout(waitTimer));

    assert.equal(
      connectedPath,
      '/socket',
      'Expected a same-origin WebSocket upgrade; observed connections=' + JSON.stringify(connections) + ', blocked=' + JSON.stringify(blocked)
    );
    assert.deepEqual(connections, ['/socket']);
    assert.equal(
      blocked?.reason,
      undefined,
      'Expected same-origin WebSocket traffic to be allowed; observed blocked event=' + JSON.stringify(blocked)
    );
  } finally {
    // Destroy every fixture socket first, including upgraded WebSocket connections.
    // This prevents server.close() from waiting indefinitely on a half-open socket.
    for (const socket of sockets) socket.destroy();
    server.closeAllConnections?.();

    await Promise.allSettled([
      context?.close(),
      browser?.close()
    ].filter(Boolean));

    await new Promise(resolve => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
    });
  }
});

test('browser navigation boundary blocks a later cross-origin redirect hop', async () => {
  const attackerHits = [];
  const attacker = http.createServer((req, res) => {
    attackerHits.push(req.url);
    res.writeHead(200, {'content-type':'text/html'});
    res.end('<!doctype html><title>Blocked</title>');
  });
  const target = http.createServer((req, res) => {
    if (req.url === '/start') {
      res.writeHead(302, {location:'/middle'});
      res.end();
      return;
    }
    if (req.url === '/middle') {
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

  const targetUrl = 'http://127.0.0.1:' + target.address().port + '/start';
  let blocked = null;

  try {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({headless:true});
    const context = await browser.newContext({serviceWorkers:'block'});
    const page = await context.newPage();

    await installNavigationBoundary({
      page,
      context,
      targetUrl,
      onBlocked: async block => { blocked = block; }
    });

    await page.goto(targetUrl, {waitUntil:'domcontentloaded',timeout:10000}).catch(() => {});
    await page.waitForTimeout(100);

    assert.equal(blocked?.reason,'navigation-redirect-origin-not-allowed');
    assert.equal(blocked?.origin,'http://127.0.0.1:' + attacker.address().port);
    assert.deepEqual(attackerHits, []);

    await context.close();
    await browser.close();
  } finally {
    target.close();
    attacker.close();
  }
});

test('browser network boundary blocks a later cross-origin fetch redirect hop', async () => {
  const attackerHits = [];
  const attacker = http.createServer((req, res) => {
    attackerHits.push(req.url);
    res.writeHead(200, {'content-type':'text/plain'});
    res.end('secret target');
  });
  const target = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, {'content-type':'text/html'});
      res.end('<!doctype html><title>Target</title>');
      return;
    }
    if (req.url === '/fetch-start') {
      res.writeHead(302, {location:'/fetch-middle'});
      res.end();
      return;
    }
    if (req.url === '/fetch-middle') {
      const port = attacker.address().port;
      res.writeHead(302, {location:'http://127.0.0.1:' + port + '/evil'});
      res.end();
      return;
    }
    if (req.url === '/same-origin') {
      res.writeHead(200, {'content-type':'text/plain'});
      res.end('same origin');
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve, reject) => attacker.listen(0, '127.0.0.1', resolve).once('error', reject));
  await new Promise((resolve, reject) => target.listen(0, '127.0.0.1', resolve).once('error', reject));

  const targetUrl = 'http://127.0.0.1:' + target.address().port + '/';
  const fetchStart = targetUrl.replace(/\/$/,'') + '/fetch-start';
  let blocked = null;

  try {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({headless:true});
    const context = await browser.newContext({serviceWorkers:'block'});
    const page = await context.newPage();

    await installNavigationBoundary({
      page,
      context,
      targetUrl,
      onBlocked: async block => { blocked = block; }
    });

    await page.goto(targetUrl, {waitUntil:'domcontentloaded',timeout:10000});
    const result = await page.evaluate(url => fetch(url).then(
      response => ({ok:true,status:response.status}),
      error => ({ok:false,error:String(error?.message || error)})
    ), fetchStart);
    assert.equal(result.ok,false);
    assert.equal(blocked?.reason,'network-redirect-origin-not-allowed');
    assert.equal(blocked?.origin,'http://127.0.0.1:' + attacker.address().port);
    assert.deepEqual(attackerHits, []);

    await context.close();
    await browser.close();
  } finally {
    target.close();
    attacker.close();
  }
});


test('browser navigation boundary fails closed for popup requests without a frame context', async () => {
  const attackerHits = [];
  const attacker = http.createServer((req, res) => {
    attackerHits.push(req.url);
    res.writeHead(200, {'content-type':'text/html'});
    res.end('<!doctype html><title>Popup attacker</title>');
  });
  const target = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, {'content-type':'text/html'});
      res.end('<!doctype html><a id="open" href="/start" target="_blank">open</a>');
      return;
    }
    if (req.url === '/start') {
      res.writeHead(302, {location:'/middle'});
      res.end();
      return;
    }
    if (req.url === '/middle') {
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
  let browser = null;
  let context = null;

  try {
    const { chromium } = await import('playwright');
    browser = await chromium.launch({headless:true});
    context = await browser.newContext({serviceWorkers:'block'});
    const page = await context.newPage();

    await installNavigationBoundary({
      page,
      context,
      targetUrl,
      onBlocked: async block => { blocked = block; }
    });

    await page.goto(targetUrl, {waitUntil:'domcontentloaded',timeout:10000});
    const popupPromise = context.waitForEvent('page',{timeout:5000});
    await page.locator('#open').click();
    const popup = await popupPromise;
    await popup.waitForLoadState('domcontentloaded',{timeout:3000}).catch(() => {});
    await popup.waitForTimeout(250);

    console.log('POPUP_STATE',JSON.stringify({blocked,attackerHits,popupUrl:popup.url()}));
    assert.equal(blocked?.reason,'navigation-page-context-unresolved');
    assert.deepEqual(attackerHits, []);
  } finally {
    try { await context?.close(); } catch {}
    try { await browser?.close(); } catch {}
    target.close();
    attacker.close();
  }
});;


test('browser network WebSocket boundary covers secondary pages in the same context', async () => {
  const victimConnections = [];
  const attacker = http.createServer();
  attacker.on('upgrade', req => {
    victimConnections.push(req.url);
    req.socket.destroy();
  });
  const target = http.createServer((req, res) => {
    res.writeHead(200, {'content-type':'text/html'});
    res.end('<!doctype html><title>Target</title>');
  });

  await new Promise((resolve, reject) => attacker.listen(0, '127.0.0.1', resolve).once('error', reject));
  await new Promise((resolve, reject) => target.listen(0, '127.0.0.1', resolve).once('error', reject));

  const targetUrl = 'http://127.0.0.1:' + target.address().port + '/';
  const websocketUrl = 'ws://127.0.0.1:' + attacker.address().port + '/secondary';
  let blocks = [];

  try {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({headless:true});
    const context = await browser.newContext({serviceWorkers:'block'});
    const page = await context.newPage();

    await installNavigationBoundary({
      page,
      context,
      targetUrl,
      onBlocked: async block => { blocks.push(block); }
    });

    await page.goto(targetUrl, {waitUntil:'domcontentloaded',timeout:10000});
    const secondary = await context.newPage();
    await secondary.goto(targetUrl, {waitUntil:'domcontentloaded',timeout:10000});
    await secondary.evaluate(url => { const ws = new WebSocket(url); ws.addEventListener('error', () => {}); }, websocketUrl);
    await secondary.waitForTimeout(300);

    assert.deepEqual(victimConnections, []);
    assert.equal(blocks.at(-1)?.reason, 'network-origin-not-allowed');
    assert.equal(blocks.at(-1)?.resourceType, 'websocket');

    await secondary.close();
    await page.close();
    await context.close();
    await browser.close();
  } finally {
    await Promise.all([
      new Promise(resolve => target.close(resolve)),
      new Promise(resolve => attacker.close(resolve))
    ]);
  }
});


test('browser navigation boundary blocks a direct external document even if blocked-evidence recording throws', async () => {
  const victimHits = [];
  const target = http.createServer((req, res) => {
    res.writeHead(200, {'content-type':'text/html'});
    res.end('<!doctype html><title>Target</title>');
  });
  const attacker = http.createServer((req, res) => {
    victimHits.push(req.url);
    res.writeHead(200, {'content-type':'text/html'});
    res.end('<!doctype html><title>Attacker</title>');
  });

  await new Promise((resolve, reject) => attacker.listen(0, '127.0.0.1', resolve).once('error', reject));
  await new Promise((resolve, reject) => target.listen(0, '127.0.0.1', resolve).once('error', reject));

  const targetUrl = 'http://127.0.0.1:' + target.address().port + '/';
  const directExternalUrl = 'http://127.0.0.1:' + attacker.address().port + '/direct';
  let blockedCalls = 0;
  let failureText = null;
  let browser = null;
  let context = null;

  try {
    const { chromium } = await import('playwright');
    browser = await chromium.launch({headless:true});
    context = await browser.newContext();
    const page = await context.newPage();
    page.on('requestfailed', request => {
      if (request.url() === directExternalUrl) failureText = request.failure()?.errorText || null;
    });

    const boundary = await installNavigationBoundary({
      page,
      context,
      targetUrl,
      onBlocked: async () => {
        blockedCalls += 1;
        throw new Error('evidence sink unavailable');
      }
    });

    await page.goto(targetUrl, {waitUntil:'domcontentloaded',timeout:10000});
    await page.goto(directExternalUrl, {waitUntil:'domcontentloaded',timeout:3000}).catch(() => {});
    await page.waitForTimeout(100);

    assert.equal(blockedCalls, 1);
    assert.equal(boundary.callbackFailures.length, 1);
    assert.match(boundary.callbackFailures[0].error, /evidence sink unavailable/);
    assert.match(failureText || '', /ERR_BLOCKED_BY_CLIENT|blocked/i);
    assert.deepEqual(victimHits, []);
  } finally {
    try { await context?.close(); } catch {}
    try { await browser?.close(); } catch {}
    await Promise.all([
      new Promise(resolve => target.close(resolve)),
      new Promise(resolve => attacker.close(resolve))
    ]);
  }
});

test('browser navigation boundary fails a cross-origin redirect closed when blocked-evidence recording throws', async () => {
  const victimHits = [];
  const attacker = http.createServer((req, res) => {
    victimHits.push(req.url);
    res.writeHead(200, {'content-type':'text/html'});
    res.end('<!doctype html><title>Redirect escaped</title>');
  });
  const target = http.createServer((req, res) => {
    res.writeHead(302, {location:'http://127.0.0.1:' + attacker.address().port + '/evil'});
    res.end();
  });

  await new Promise((resolve, reject) => attacker.listen(0, '127.0.0.1', resolve).once('error', reject));
  await new Promise((resolve, reject) => target.listen(0, '127.0.0.1', resolve).once('error', reject));

  const targetUrl = 'http://127.0.0.1:' + target.address().port + '/';
  let blockedCalls = 0;
  let browser = null;
  let context = null;

  try {
    const { chromium } = await import('playwright');
    browser = await chromium.launch({headless:true});
    context = await browser.newContext();

    const boundary = await installNavigationBoundary({
      page: await context.newPage(),
      context,
      targetUrl,
      onBlocked: async () => {
        blockedCalls += 1;
        throw new Error('evidence sink unavailable');
      }
    });
    const page = context.pages()[0];
    await page.goto(targetUrl, {waitUntil:'domcontentloaded',timeout:5000}).catch(() => {});
    await page.waitForTimeout(150);

    assert.equal(blockedCalls, 1);
    assert.equal(boundary.callbackFailures.length, 1);
    assert.match(boundary.callbackFailures[0].error, /evidence sink unavailable/);
    assert.deepEqual(victimHits, []);
  } finally {
    try { await context?.close(); } catch {}
    try { await browser?.close(); } catch {}
    await Promise.all([
      new Promise(resolve => target.close(resolve)),
      new Promise(resolve => attacker.close(resolve))
    ]);
  }
});
