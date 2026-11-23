import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');

async function startStaticSite() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-landing-'));
  await fs.cp(SITE, dir, {recursive:true});
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405); res.end(); return;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    } catch {
      res.writeHead(400); res.end('bad request'); return;
    }
    const relativePath = pathname === '/' ? '/index.html' : pathname;
    const filePath = path.resolve(dir, '.' + relativePath);
    if (filePath !== dir && !filePath.startsWith(dir + path.sep)) {
      res.writeHead(403); res.end('forbidden'); return;
    }
    try {
      const body = await fs.readFile(filePath);
      const extension = path.extname(filePath).toLowerCase();
      const type = ({
        '.html':'text/html; charset=utf-8',
        '.svg':'image/svg+xml',
        '.json':'application/json',
        '.css':'text/css; charset=utf-8',
        '.js':'text/javascript; charset=utf-8',
        '.png':'image/png',
        '.jpg':'image/jpeg',
        '.jpeg':'image/jpeg',
        '.ico':'image/x-icon'
      })[extension] || 'application/octet-stream';
      res.writeHead(200, {'content-type':type,'cache-control':'no-store'});
      if (req.method === 'HEAD') res.end(); else res.end(body);
    } catch {
      res.writeHead(404); res.end('not found');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const {port} = server.address();
  return {
    url:'http://127.0.0.1:' + port + '/',
    async close() {
      await new Promise(resolve => server.close(resolve));
      await fs.rm(dir,{recursive:true,force:true});
    }
  };
}

test('production Living Trace site renders, navigation/assets/legal routes work, and commercial CTAs are honest', async () => {
  const site = await startStaticSite();
  const browser = await chromium.launch({headless:true});
  const errors = [];
  const badLocalResponses = [];
  try {
    const page = await browser.newPage({viewport:{width:1280,height:900}});
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({status:200,contentType:'text/css',body:''}));
    await page.route('https://fonts.gstatic.com/**', route => route.abort());
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    page.on('response', response => {
      if (response.url().startsWith(site.url) && response.status() >= 400) {
        badLocalResponses.push({url:response.url(),status:response.status()});
      }
    });

    await page.goto(site.url, {waitUntil:'load'});
    assert.match(await page.title(), /WITNESS — The Living Trace/);
    assert.match((await page.locator('h1').innerText()).replace(/\s+/g,' ').trim(), /From observed event to defensible conclusion/);
    assert.equal(await page.locator('#traceCanvas').count(),1);
    assert.equal(await page.locator('header nav a[href="#capabilities"]').count(),1);
    assert.equal(await page.locator('header nav a[href="#pricing"]').count(),1);
    assert.ok(await page.locator('#capabilities').count());
    assert.ok(await page.locator('#pricing').count());

    const freeCard = page.locator('.price-card').filter({has:page.getByRole('heading',{name:'Free'})});
    const proCard = page.locator('.price-card').filter({has:page.getByRole('heading',{name:'Pro'})});
    const enterpriseCard = page.locator('.price-card').filter({has:page.getByRole('heading',{name:'Enterprise Shield'})});
    assert.equal(await freeCard.count(),1);
    assert.equal(await proCard.count(),1);
    assert.equal(await enterpriseCard.count(),1);
    assert.match(await freeCard.innerText(), /\$0/);
    assert.match(await proCard.innerText(), /\$99/);
    assert.match(await proCard.innerText(), /one repository per Pro licence/i);
    assert.match(await enterpriseCard.innerText(), /\$499/);
    assert.match(await enterpriseCard.innerText(), /not on sale yet/i);
    assert.doesNotMatch(await page.locator('#pricing').innerText(), /\$999|\$2,498|Protection Engine Add-on/i);

    await freeCard.getByRole('button',{name:'Get started free'}).click();
    assert.equal(await page.locator('#starterModal.open').count(),1);
    assert.match(await page.locator('#starterModal').innerText(),/Free plan available/);
    assert.match(await page.locator('#starterModal a.btn-primary').getAttribute('href'),/^mailto:/);
    await page.locator('#starterModal .modal-close').click();

    await proCard.getByRole('button',{name:'Request Pro access'}).click();
    assert.equal(await page.locator('#proModal.open').count(),1);
    assert.match(await page.locator('#proModal').innerText(),/\$99 per month per repository/);
    assert.match(await page.locator('#proModal a.btn-primary').getAttribute('href'),/^mailto:/);
    await page.locator('#proModal .modal-close').click();

    await enterpriseCard.getByRole('button',{name:'Contact us'}).click();
    assert.equal(await page.locator('#enterpriseModal.open').count(),1);
    assert.match(await page.locator('#enterpriseModal a.btn-primary').getAttribute('href'),/^mailto:/);
    await page.locator('#enterpriseModal .modal-close').click();

    for (const route of ['/privacy.html','/terms.html','/refund-policy.html']) {
      const response = await page.goto(new URL(route,site.url).href,{waitUntil:'load'});
      assert.equal(response.status(),200,route);
      assert.match(await page.locator('h1').innerText(),/Privacy|Terms|Refund/i,route);
    }

    await page.setViewportSize({width:390,height:844});
    await page.goto(site.url,{waitUntil:'load'});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth),true,'mobile layout must not overflow horizontally');
    assert.equal(await page.locator('#traceCanvas').count(),1);

    assert.deepEqual(badLocalResponses,[],'local site assets/routes must resolve: '+JSON.stringify(badLocalResponses));
    assert.deepEqual(errors,[],'landing page must not emit browser errors: '+errors.join(' | '));
  } finally {
    await browser.close();
    await site.close();
  }
});
