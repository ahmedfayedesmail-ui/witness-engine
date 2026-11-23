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
  const server = http.createServer(async (req, res) => {
    const urlPath = new URL(req.url, 'http://127.0.0.1').pathname;
    const filePath = path.join(dir, urlPath === '/' ? 'index.html' : urlPath.slice(1));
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
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const {port} = server.address();
  return {
    url: 'http://127.0.0.1:' + port + '/',
    async close() {
      await new Promise(resolve => server.close(resolve));
      await fs.rm(dir, {recursive:true, force:true});
    }
  };
}

test('public landing page has working navigation, proof, free start, pricing that buys nothing unavailable, and mobile menu', async t => {
  const site = await startStaticSite();
  const browser = await chromium.launch({headless:true});
  const errors = [];
  try {
    const page = await browser.newPage({viewport:{width:1280,height:900}});
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });

    await page.goto(site.url, {waitUntil:'networkidle'});
    await expectText(page.locator('h1'), 'From observed event\nto defensible\nconclusion');
    await expectText(page.locator('#runLabel'), 'Source run: landing-smoke');
    assert.equal(await page.locator('[data-proof="pagesVisited"]').first().textContent(), '12');
    assert.equal(await page.locator('#status').textContent(), 'Authenticated proof feed loaded.');
    await expectText(page.locator('#proofPillText'), 'Authenticated');

    for (const href of ['#product','#claim-checks','#proof','#pricing']) {
      const link = page.locator('a[href="' + href + '"]').first();
      assert.ok(await link.count(), 'missing navigation link ' + href);
      assert.ok(await page.locator(href).count(), 'missing target ' + href);
    }

    await page.getByRole('button', {name:'Start free scan'}).first().click();
    await expectText(page.locator('#modalTitle'), 'Start with the Free path');
    assert.equal(await page.locator('#modal .command').textContent(), 'npm install @witness-engine/cli');
    assert.ok(await page.locator('#modal a[href*="npmjs.com/package/@witness-engine/cli"]').count());
    assert.ok(await page.locator('#modal a[href*="docs/quick-start-guide.md"]').count());
    assert.match(await page.locator('#modal a[data-mail]').first().getAttribute('href'), /^mailto:support@witness-engine.com\?subject=WITNESS%20access&/);
    await page.getByRole('button', {name:'Close'}).click();

    await page.getByRole('button', {name:'Open navigation'}).click();
    assert.equal(await page.locator('#mobileLinks.open').count(), 1);
    await page.locator('#mobileLinks a[href="#proof"]').click();
    await page.waitForTimeout(50);
    assert.match(page.url(), /#proof$/);

    await page.locator('#pricing').getByRole('button', {name:'Start free'}).click();
    await expectText(page.locator('#modalTitle'), 'Start with the Free path');
    await page.getByRole('button', {name:'Close'}).click();

    // No checkout exists: Pro is requested by email.
    await page.locator('#pricing').getByRole('button', {name:'Request Pro access'}).click();
    await expectText(page.locator('#modalTitle'), 'Pro access');
    const proMail = page.locator('#modal a[data-mail]').first();
    assert.equal(await proMail.getAttribute('href'), 'mailto:support@witness-engine.com?subject=WITNESS%20Pro%20access&body=I%20would%20like%20access%20to%20WITNESS%20Pro.');
    await page.getByRole('button', {name:'Close'}).click();

    await page.locator('#pricing').getByRole('button', {name:'About Enterprise Shield'}).click();
    await expectText(page.locator('#modalTitle'), 'Enterprise Shield');
    assert.match(await page.locator('#modal a[data-mail]').first().getAttribute('href'), /^mailto:support@witness-engine.com\?/);
    await page.getByRole('button', {name:'Close'}).click();

    // Enterprise Shield is not on sale and the Protection Engine add-on is withdrawn: nothing on the page buys either.
    await page.locator('#enterprise').scrollIntoViewIfNeeded();
    assert.equal(await page.locator('#enterprise.price-card').count(), 1);
    assert.match(await page.locator('#enterprise .price-period').textContent(), /not on sale yet/);
    assert.equal(await page.locator('#enterpriseAddonToggle').count(), 0);
    assert.doesNotMatch(await page.locator('#pricing').textContent(), /\$999|\$2,498|Get Pro|Get Enterprise|Configure Enterprise/);

    const desktopErrors = [...errors];
    assert.deepEqual(desktopErrors, [], 'landing page emitted browser errors: ' + desktopErrors.join(' | '));

    // Without the proof feed the card says so, and shows no numbers and no authenticated result.
    const offline = await browser.newPage({viewport:{width:1280,height:900}});
    await offline.route('**/witness-public-proof.json', route => route.fulfill({status:404, body:'not found'}));
    await offline.goto(site.url, {waitUntil:'networkidle'});
    await expectText(offline.locator('#proofPillText'), 'Unavailable');
    await expectText(offline.locator('#runLabel'), 'Proof feed unavailable.');
    assert.equal(await offline.locator('[data-proof="pagesVisited"]').first().textContent(), '—');
    assert.doesNotMatch(await offline.locator('.proof-card').textContent(), /Authenticated/);
    await offline.close();

    await page.setViewportSize({width:390,height:844});
    await page.getByRole('button', {name:'Open navigation'}).click();
    assert.equal(await page.locator('#mobileLinks.open').count(), 1);
    assert.ok(await page.locator('#mobileLinks a[href="#pricing"]').count());
    await page.locator('#mobileLinks a[href="#pricing"]').click();
    assert.equal(await page.locator('#mobileLinks.open').count(), 0);
  } finally {
    await browser.close();
    await site.close();
  }
});

async function expectText(locator, expected) {
  await locator.waitFor();
  const value = (await locator.textContent()).trim();
  assert.equal(value, expected);
}
