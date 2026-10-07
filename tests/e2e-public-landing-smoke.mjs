import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function startStaticSite() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-landing-'));
  await fs.copyFile(path.join(ROOT, 'site/index.html'), path.join(dir, 'index.html'));
  await fs.copyFile(path.join(ROOT, 'site/get-started.html'), path.join(dir, 'get-started.html'));
  await fs.copyFile(path.join(ROOT, 'site/checkout/complete.html'), path.join(dir, 'checkout-complete.html'));
  await fs.copyFile(path.join(ROOT, 'site/license-download.html'), path.join(dir, 'license-download.html'));
  await fs.copyFile(path.join(ROOT, 'site/terms.html'), path.join(dir, 'terms.html'));
  await fs.copyFile(path.join(ROOT, 'site/privacy.html'), path.join(dir, 'privacy.html'));
  await fs.copyFile(path.join(ROOT, 'site/refund-policy.html'), path.join(dir, 'refund-policy.html'));
  await fs.writeFile(path.join(dir, 'witness-public-proof.json'), JSON.stringify({
    schema: 'witness-public-proof.v1',
    source: {runId: 'landing-smoke'},
    metrics: {
      pagesVisited: 12,
      actionsInventoried: 9,
      safeActionsExecuted: 7,
      confirmedFindings: 2,
      medium: 1,
      low: 1,
      high: 0,
      businessTruthChecks: 3,
      businessTruthContradictions: 0
    }
  }));
  const sockets = new Set();
  const server = http.createServer(async (req, res) => {
    const urlPath = new URL(req.url, 'http://127.0.0.1').pathname;
    if (urlPath === '/favicon.ico') {
      res.writeHead(204, {'cache-control': 'no-store'});
      res.end();
      return;
    }
    if (urlPath === '/api/license/status') {
      res.writeHead(403, {'content-type': 'application/json', 'cache-control': 'no-store'});
      res.end(JSON.stringify({
        ok: false,
        error: 'LICENSE_DOWNLOAD_TOKEN_INVALID',
        message: 'This secure download link is invalid or has expired. Please use the latest WITNESS license email.'
      }));
      return;
    }
    const routeMap = Object.freeze({
      '/': 'index.html',
      '/get-started': 'get-started.html',
      '/checkout/complete': 'checkout-complete.html',
      '/license-download': 'license-download.html',
      '/terms': 'terms.html',
      '/privacy': 'privacy.html',
      '/refund-policy': 'refund-policy.html'
    });
    const relativePath = routeMap[urlPath] || urlPath.slice(1);
    const filePath = path.join(dir, relativePath);
    if (!filePath.startsWith(dir + path.sep)) {
      res.writeHead(403); res.end('forbidden'); return;
    }
    try {
      const body = await fs.readFile(filePath);
      const type = filePath.endsWith('.json') ? 'application/json' : 'text/html; charset=utf-8';
      res.writeHead(200, {'content-type': type, 'cache-control': 'no-store'});
      res.end(body);
    } catch {
      res.writeHead(404); res.end('not found');
    }
  });
  server.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const {port} = server.address();
  return {
    url: 'http://127.0.0.1:' + port + '/',
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise(resolve => server.close(resolve));
      await fs.rm(dir, {recursive:true, force:true});
    }
  };
}

test('public landing page has working navigation, proof, free start, pricing, add-ons and mobile menu', async t => {
  const site = await startStaticSite();
  const browser = await chromium.launch({headless:true});
  const context = await browser.newContext({viewport:{width:1280,height:900}});
  let page = null;
  const errors = [];
  try {
    page = await context.newPage();
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });

    await page.goto(site.url, {waitUntil:'domcontentloaded'});
    await expectText(page.locator('h1'), 'Know what changed before it ships.');
    await expectText(page.locator('#runLabel'), 'Source run: landing-smoke');
    assert.equal(await page.locator('[data-proof="pagesVisited"]').first().textContent(), '12');
    assert.equal(await page.locator('#status').textContent(), 'Authenticated proof feed loaded.');

    for (const href of ['#product','#deep-behavior','#compatibility','#proof','#pricing','#addons']) {
      const link = page.locator('a[href="' + href + '"]').first();
      assert.ok(await link.count(), 'missing navigation link ' + href);
      assert.ok(await page.locator(href).count(), 'missing target ' + href);
    }

    await page.getByRole('button', {name:'Start free scan'}).first().click();
    await expectText(page.locator('#modalTitle'), 'Start with the Free path');
    assert.equal(await page.locator('#modal .command').textContent(), 'npm install @witness-engine/cli');
    assert.ok(await page.locator('#modal a[href*="npmjs.com/package/@witness-engine/cli"]').count());
    assert.ok(await page.locator('#modal a[href="/get-started"]').count());
    await page.getByRole('link', {name:'Open Getting Started'}).click();
    await page.waitForURL(url => new URL(url).pathname === '/get-started');
    await page.locator('h1').waitFor();
    await expectText(page.locator('h1'), 'From license to first verified run.');
    assert.equal(await page.locator('meta[name="robots"]').getAttribute('content'), 'noindex,nofollow,noarchive');
    await page.goBack({waitUntil:'domcontentloaded'});
    await page.reload({waitUntil:'domcontentloaded'});

    await page.goto(site.url + 'checkout/complete', {waitUntil:'commit'});
    await page.locator('h1').waitFor();
    await expectText(page.locator('h1'), 'Thanks — we’re confirming your purchase.');
    assert.equal(await page.locator('meta[name="robots"]').getAttribute('content'), 'noindex,nofollow,noarchive');
    assert.match(await page.locator('.note').first().textContent(), /not proof of payment/i);
    assert.match(await page.locator('.note').first().textContent(), /do not submit a second payment/i);
    assert.match(await page.locator('body').textContent(), /authenticated provider event/i);

    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1),
      'checkout confirmation page has horizontal overflow'
    );

    await page.goto(site.url + 'license-download', {waitUntil:'commit'});
    await page.locator('h1').waitFor();
    await expectText(page.locator('h1'), 'Your license is ready.');
    assert.equal(await page.locator('meta[name="robots"]').getAttribute('content'), 'noindex,nofollow,noarchive');
    assert.match(await page.locator('#error').textContent(), /missing or expired/i);

    for (const route of [
      ['/terms', 'Terms & Conditions'],
      ['/privacy', 'Privacy Policy'],
      ['/refund-policy', 'Refund Policy']
    ]) {
      await page.goto(site.url + route[0].replace(/^\//, ''), {waitUntil:'domcontentloaded'});
      await page.locator('h1').waitFor();
      await expectText(page.locator('h1'), route[1]);
      assert.ok(await page.locator('meta[name="description"]').count());
      assert.ok(await page.locator('body').textContent().then(text => !text.includes('�')), 'legal page contains replacement-character encoding damage');
    }

    await page.goto(site.url, {waitUntil:'domcontentloaded'});
    await page.locator('#runLabel').waitFor();

    await page.getByRole('button', {name:'Open navigation'}).click();
    assert.equal(await page.locator('#mobileLinks.open').count(), 1);
    await page.locator('#mobileLinks a[href="#proof"]').click();
    await page.waitForTimeout(50);
    assert.match(page.url(), /#proof$/);

    await page.locator('#pricing').getByRole('button', {name:'Start free'}).click();
    await expectText(page.locator('#modalTitle'), 'Start with the Free path');
    await page.getByRole('button', {name:'Close'}).click();

    await page.locator('#pricing').getByRole('button', {name:/Get Pro/}).click();
    await expectText(page.locator('#modalTitle'), 'Pro activation');
    const proMail = page.locator('#modal a[data-mail]').first();
    assert.equal(await proMail.getAttribute('href'), 'mailto:support@witness-engine.com?subject=WITNESS%20Pro%20activation&body=I%20want%20to%20activate%20WITNESS%20Pro.');
    await page.getByRole('button', {name:'Close'}).click();

    await page.locator('#pricing').getByRole('button', {name:'Get Enterprise'}).click();
    await expectText(page.locator('#modalTitle'), 'Enterprise Shield');
    assert.match(await page.locator('#modal a[data-mail]').first().getAttribute('href'), /^mailto:support@witness-engine.com\?/);
    await page.getByRole('button', {name:'Close'}).click();

    await page.locator('#addons').scrollIntoViewIfNeeded();
    assert.equal(await page.locator('.addon-band').count(), 0);
    assert.equal(await page.locator('#addons.price-card').count(), 1);
    const addonToggle = page.locator('#enterpriseAddonToggle');
    assert.equal(await addonToggle.isChecked(), false);
    await expectText(page.locator('#addonCount'), 'Add-on not selected');
    await expectText(page.locator('#addonFormula'), '$1,499 / repository / month');
    await addonToggle.check();
    assert.equal(await addonToggle.isChecked(), true);
    await expectText(page.locator('#addonCount'), 'Add-on selected');
    await expectText(page.locator('#addonFormula'), '$2,498 initial payment');
    await page.getByRole('button', {name:'Configure Enterprise'}).click();
    await expectText(page.locator('#modalTitle'), 'Configure Enterprise');
    assert.match(await page.locator('#modal a[data-mail]').first().getAttribute('href'), /^mailto:support@witness-engine.com\?/);
    await page.getByRole('button', {name:'Close'}).click();

    const desktopErrors = [...errors];
    assert.deepEqual(desktopErrors, [], 'landing page emitted browser errors: ' + desktopErrors.join(' | '));
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1),
      'desktop landing page has horizontal overflow'
    );

    await page.setViewportSize({width:390,height:844});
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('#runLabel').waitFor();
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1),
      'mobile landing page has horizontal overflow'
    );
    await page.getByRole('button', {name:'Open navigation'}).click();
    assert.equal(await page.locator('#mobileLinks.open').count(), 1);
    assert.ok(await page.locator('#mobileLinks a[href="#addons"]').count());
    await page.locator('#mobileLinks a[href="#addons"]').click();
    assert.equal(await page.locator('#mobileLinks.open').count(), 0);
  } finally {
    await site.close();
    await page?.close({runBeforeUnload:false});
    await context.close();
    await browser.close();
  }
});

async function expectText(locator, expected) {
  await locator.waitFor();
  const value = (await locator.textContent()).trim();
  assert.equal(value, expected);
}
