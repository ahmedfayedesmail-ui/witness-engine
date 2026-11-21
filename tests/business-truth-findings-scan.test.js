import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { findingDedupeKey, writeReplayScript } from '../src/reproduction.js';

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Order</title></head><body>
<h1>Order</h1><button id="confirm">Continue</button><button id="next">Next step</button><p id="status">Ready</p>
<script>for (const id of ['confirm','next']) document.getElementById(id).addEventListener('click',()=>{document.getElementById('status').textContent='Order confirmed';});</script>
</body></html>`;

const btFinding = ({checkId = 'order-status', page = 'http://127.0.0.1/checkout', persona = 'guest', selector = '#confirm'} = {}) => ({
  code: 'BUSINESS-TRUTH-001', page, persona, evidence: {checkId, action: {selector, text: 'Continue'}}
});

test('finding dedupe key merges repeats of one occurrence and keeps distinct ones apart', () => {
  assert.equal(findingDedupeKey(btFinding()), findingDedupeKey(btFinding()));
  assert.notEqual(findingDedupeKey(btFinding()), findingDedupeKey(btFinding({checkId: 'order-payment'})));
  assert.notEqual(findingDedupeKey(btFinding()), findingDedupeKey(btFinding({selector: '#next'})));
  assert.notEqual(findingDedupeKey(btFinding()), findingDedupeKey(btFinding({page: 'http://127.0.0.1/orders'})));
  assert.notEqual(findingDedupeKey(btFinding()), findingDedupeKey(btFinding({persona: 'customer'})));
  // Findings without a business-truth check keep their previous key, with an empty last part.
  assert.equal(findingDedupeKey({code: 'BEHAVIOR-001', page: 'p', persona: 'guest', evidence: {action: {selector: '#a'}}}), 'BEHAVIOR-001|p|guest|#a|||');
});

test('replay scripts are written per occurrence and describe that finding', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-replay-occurrence-'));
  try {
    const withRepro = (f) => ({...f, evidence: {...f.evidence, reproduction: {startUrl: f.page, persona: f.persona, action: 'Continue', selector: f.evidence.action.selector, replay: ['Open the start URL', `Locate: ${f.evidence.action.selector}`]}}});
    const a = withRepro(btFinding());
    const b = withRepro(btFinding({checkId: 'order-payment'}));
    const c = withRepro(btFinding({selector: '#next'}));
    const paths = [await writeReplayScript(dir, a), await writeReplayScript(dir, b), await writeReplayScript(dir, c)];
    assert.equal(new Set(paths).size, 3, 'distinct findings share a replay file: ' + paths.join(', '));
    for (const p of paths) assert.match(p, /^replay\/BUSINESS-TRUTH-001-guest-[0-9a-f]{12}\.mjs$/);
    assert.doesNotMatch(paths.join(' '), /127\.0\.0\.1|checkout/, 'page URL leaked into a replay file name');

    // A repeat of the same occurrence reuses its file with identical content.
    const before = await fs.readFile(path.join(dir, paths[0]), 'utf8');
    assert.equal(await writeReplayScript(dir, withRepro(btFinding())), paths[0]);
    assert.equal(await fs.readFile(path.join(dir, paths[0]), 'utf8'), before);

    // Each file replays its own finding, and writing the others did not overwrite it.
    for (const [p, f] of [[paths[0], a], [paths[1], b], [paths[2], c]]) {
      const code = await fs.readFile(path.join(dir, p), 'utf8');
      assert.ok(code.includes(`page.locator(${JSON.stringify(f.evidence.action.selector)}).first().click(`), p + ' clicks the wrong control');
      assert.ok(code.includes(`"checkId": ${JSON.stringify(f.evidence.checkId)}`), p + ' names the wrong check');
      assert.ok(code.includes(`Locate: ${f.evidence.action.selector}`), p + ' lost its reproduction steps');
    }
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

async function launchable() {
  try { const {chromium} = await import('playwright'); const b = await chromium.launch({headless: true}); await b.close(); return true; } catch { return false; }
}

test('scan records each business-truth contradiction once per occurrence, with its own evidence', async (t) => {
  if (!(await launchable())) { t.skip('Playwright Chromium is not installed'); return; }
  process.env.WITNESS_UNLICENSED_DEV = '1';
  const { createLocalAuthorization } = await import('../src/authorization.js');
  const { createDevelopmentLicense } = await import('../src/dev-license.js');
  const { scanApplication } = await import('../src/scanner.js');
  const server = http.createServer((req, res) => {
    if (req.url === '/api/order/42') { res.writeHead(200, {'content-type': 'application/json'}); res.end(JSON.stringify({status: 'pending', payment_status: 'unpaid'})); return; }
    if (req.url === '/robots.txt' || req.url === '/sitemap.xml') { res.writeHead(404); res.end(); return; }
    res.writeHead(200, {'content-type': 'text/html'}); res.end(PAGE);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-bt-findings-scan-'));
  try {
    await promisify(execFile)('git', ['init', '-q'], {cwd: root});
    const repoUrl = 'https://github.com/example/bt-findings-fixture';
    const dev = createDevelopmentLicense({repoUrl});
    const licenseFile = path.join(root, 'license.json');
    const keyFile = path.join(root, 'license.pem');
    await fs.writeFile(licenseFile, JSON.stringify(dev.license));
    await fs.writeFile(keyFile, dev.publicKeyPem);
    const grant = await createLocalAuthorization({url: origin, repo: root, ttlHours: 1});
    const output = path.join(root, 'run');
    const check = (id, assertionPath) => ({
      id, when: {pathPattern: '/checkout', actionTextPattern: 'continue|next'},
      browser: {successPattern: 'order confirmed'},
      api: {method: 'GET', path: '/api/order/42', expectStatus: 200},
      state: {assertions: [{path: assertionPath, equals: assertionPath === 'status' ? 'confirmed' : 'paid'}]},
      verification: {pollAttempts: 1}
    });
    const result = await scanApplication({
      url: origin + '/checkout', repo: root, authorization: grant, allowPrivate: true, output, personas: ['guest'],
      allowSafeActions: true, maxPages: 1, licenseFile, licensePublicKeyFile: keyFile, licenseRepoUrl: repoUrl,
      businessTruth: {schema: 'witness-business-truth.v1', checks: [check('order-status', 'status'), check('order-payment', 'payment_status')]}
    });

    // Occurrences that actually happened: one per (check, clicked control) with a CONTRADICTION verdict.
    const transitions = result.pages.flatMap(p => p.transitions || []);
    const occurrences = transitions.flatMap(tr => (tr.businessTruth || []).filter(o => o.verdict === 'CONTRADICTION').map(o => `${o.checkId}|${tr.action?.selector}`));
    const expected = [...new Set(occurrences)].sort();
    assert.ok(expected.length >= 2, 'fixture produced fewer than two distinct contradiction occurrences: ' + JSON.stringify(expected));
    assert.ok(expected.some(k => k.startsWith('order-status|')) && expected.some(k => k.startsWith('order-payment|')));

    const bt = result.findings.filter(f => f.code === 'BUSINESS-TRUTH-001');
    assert.deepEqual(bt.map(f => `${f.evidence.checkId}|${f.evidence.action?.selector}`).sort(), expected);
    assert.equal(new Set(bt.map(findingDedupeKey)).size, bt.length);
    assert.equal(result.summary.businessTruthContradictions, bt.length);
    assert.equal(result.summary.confirmedFindings, result.findings.filter(f => ['confirmed', 'reproduced'].includes(f.confidence)).length);
    assert.equal(result.summary.confirmedFindings + result.summary.observedFindings, result.findings.length);

    for (const f of bt) {
      assert.ok(f.evidence.action?.selector, 'finding lost its action');
      assert.equal(f.evidence.reproduction.selector, f.evidence.action.selector);
      assert.ok(f.evidence.verification?.attempts?.length >= 1, 'finding lost its verification attempts');
      assert.ok(f.evidence.screenshot && fsSync.existsSync(path.join(output, f.evidence.screenshot)), 'missing screenshot ' + f.evidence.screenshot);
      assert.ok(f.evidence.replayScript && fsSync.existsSync(path.join(output, f.evidence.replayScript)), 'missing replay ' + f.evidence.replayScript);
      // The referenced replay reproduces this finding: its start URL, its control, its check and its steps.
      const code = await fs.readFile(path.join(output, f.evidence.replayScript), 'utf8');
      const selector = f.evidence.action.selector;
      assert.ok(code.includes(`page.goto(${JSON.stringify(f.evidence.reproduction.startUrl)}`), f.evidence.replayScript + ' opens the wrong page');
      assert.ok(code.includes(`page.locator(${JSON.stringify(selector)}).first().click(`), f.evidence.replayScript + ' clicks the wrong control');
      assert.ok(code.includes(`"checkId": ${JSON.stringify(f.evidence.checkId)}`), f.evidence.replayScript + ' names the wrong check');
      for (const step of f.evidence.reproduction.replay) assert.ok(code.includes(JSON.stringify(step)), f.evidence.replayScript + ' lost step: ' + step);
      for (const other of bt.filter(o => o.evidence.action.selector !== selector)) {
        assert.ok(!code.includes(`page.locator(${JSON.stringify(other.evidence.action.selector)})`), f.evidence.replayScript + ' replays another control');
      }
    }
    assert.equal(new Set(bt.map(f => f.evidence.replayScript)).size, bt.length, 'distinct findings share a replay script');

    // One finding.confirmed evidence entry per contradiction verdict (no copy without an action).
    const entries = (await fs.readFile(path.join(output, 'evidence.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    const confirmed = entries.filter(e => e.type === 'finding.confirmed' && e.payload?.code === 'BUSINESS-TRUTH-001');
    assert.equal(confirmed.length, occurrences.length);
    assert.ok(confirmed.every(e => e.payload.evidence?.action?.selector));
    // Every evidence entry points at the replay of its own occurrence.
    const replayByKey = new Map(bt.map(f => [`${f.evidence.checkId}|${f.evidence.action.selector}`, f.evidence.replayScript]));
    for (const e of confirmed) assert.equal(e.payload.evidence.replayScript, replayByKey.get(`${e.payload.evidence.checkId}|${e.payload.evidence.action.selector}`));
    const observed = entries.filter(e => e.type === 'business-truth.observed' && e.payload?.verdict === 'CONTRADICTION');
    assert.equal(observed.length, occurrences.length);
    const { verifyEvidenceBundle } = await import('../src/evidence.js');
    assert.equal((await verifyEvidenceBundle(output)).valid, true);
  } finally {
    server.close();
    delete process.env.WITNESS_UNLICENSED_DEV;
    await fs.rm(root, {recursive: true, force: true});
  }
});
