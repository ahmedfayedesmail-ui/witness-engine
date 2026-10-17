import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn, execFile} from 'node:child_process';
import {createServer} from 'node:net';
import {promisify} from 'node:util';
import {validateCompatibilityInputs} from '../src/compatibility-contract.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const requestedPort = Number(process.env.WITNESS_COMPAT_PORT || 0);
const compatibilityMatrix = JSON.parse(await fs.readFile(path.join(ROOT,'docs','compatibility-matrix.v1.json'),'utf8'));
const compatibilityEvidence = JSON.parse(await fs.readFile(path.join(ROOT,'docs','compatibility-evidence','frameworks-v1.json'),'utf8'));
validateCompatibilityInputs(compatibilityMatrix,compatibilityEvidence);

async function pickPort(preferred = 0) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(preferred, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

const PORT = await pickPort(requestedPort);
const BASE = 'http://127.0.0.1:' + PORT;
const OUTPUT = process.env.WITNESS_COMPATIBILITY_OUTPUT || path.join(ROOT, 'runs', 'compatibility-matrix.json');

async function waitFor(url, timeoutMs = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok || response.status === 403 || response.status === 503) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error('Timed out waiting for compatibility fixture: ' + url);
}

async function runCommand(file, args, options = {}) {
  try {
    const result = await execFileAsync(file, args, {maxBuffer: 4 * 1024 * 1024, ...options});
    return {code:0, stdout:result.stdout, stderr:result.stderr};
  } catch (error) {
    return {code:Number(error?.code) || 1, stdout:String(error?.stdout || ''), stderr:String(error?.stderr || error?.message || '')};
  }
}

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

await fs.mkdir(path.dirname(OUTPUT), {recursive:true});
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-compatibility-matrix-'));
const fixturePath = path.join(ROOT, 'fixtures', 'compatibility-lab', 'server.mjs');
const fixture = spawn(process.execPath, [fixturePath], {
  cwd: ROOT,
  env: {...process.env, PORT:String(PORT)},
  stdio:['ignore','pipe','pipe']
});

try {
  await waitFor(BASE + '/');

  const browserEvidence = {
    status:'unmeasured',
    runtime:null,
    spa:false,
    redirect:false,
    api:false,
    apiFailure:false,
    static:false,
    rtl:false,
    notes:[]
  };

  try {
    const {chromium} = await import('playwright');
    const browser = await chromium.launch({headless:true});
    const context = await browser.newContext();
    const page = await context.newPage();
    browserEvidence.status = 'PASS';
    browserEvidence.runtime = 'playwright-chromium';

    await page.goto(BASE + '/spa', {waitUntil:'domcontentloaded'});
    await page.locator('#spa-transition').click();
    browserEvidence.spa = page.url().endsWith('/spa/dashboard') &&
      (await page.locator('#spa-state').textContent()) === 'transitioned-state';

    await page.goto(BASE + '/redirect', {waitUntil:'domcontentloaded'});
    browserEvidence.redirect = page.url().endsWith('/static');

    let failedApiSeen = false;
    page.on('response', response => {
      if (response.url().endsWith('/api/fail') && response.status() === 503) failedApiSeen = true;
    });
    await page.goto(BASE + '/network', {waitUntil:'domcontentloaded'});
    await page.waitForTimeout(500);
    browserEvidence.api = (await page.locator('h1').textContent()) === 'Network degradation';
    browserEvidence.apiFailure = failedApiSeen;

    await page.goto(BASE + '/sensitive', {waitUntil:'domcontentloaded'});
    await page.waitForTimeout(500);
    browserEvidence.sensitiveFetch = (await page.locator('#secret-state').textContent()).includes('without rendering its values');

    await page.goto(BASE + '/static', {waitUntil:'domcontentloaded'});
    browserEvidence.static = (await page.locator('h1').textContent()) === 'Static Fixture' &&
      (await page.locator('form').count()) === 1;

    await page.goto(BASE + '/rtl', {waitUntil:'domcontentloaded'});
    browserEvidence.rtl = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      dir: document.documentElement.dir
    }));

    await context.close();
    await browser.close();
  } catch (error) {
    browserEvidence.status = 'UNAVAILABLE';
    browserEvidence.notes.push(String(error?.message || error));
  }

  const licenseDir = path.join(temp, 'license');
  const grantPath = path.join(temp, 'grant.json');
  let licenseRun = await runCommand(process.execPath, [
    path.join(ROOT, 'tests', 'create-ci-license.mjs'), licenseDir
  ], {cwd:ROOT});
  if (licenseRun.code !== 0) throw new Error('Could not create CI fixture license: ' + licenseRun.stderr);

  let grantRun = await runCommand(process.execPath, [
    path.join(ROOT, 'bin', 'witness.js'), 'target', 'authorize-local',
    '--url', BASE, '--repo', ROOT, '--output', grantPath
  ], {cwd:ROOT});
  if (grantRun.code !== 0) throw new Error('Could not create local compatibility authorization: ' + grantRun.stderr);

  const scans = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const output = path.join(temp, 'scan-' + attempt);
    const scan = await runCommand(process.execPath, [
      path.join(ROOT, 'bin', 'witness.js'), 'scan',
      '--url', BASE + '/',
      '--grant', grantPath,
      '--license', path.join(licenseDir, 'license.json'),
      '--license-public-key', path.join(licenseDir, 'public.pem'),
      '--allow-private-origin',
      '--personas', 'guest,rtl,mobile,desktop',
      '--max-pages', '8',
      '--output', output
    ], {cwd:ROOT});

    if (![0,10].includes(scan.code)) {
      throw new Error('Compatibility scan failed unexpectedly: ' + scan.stderr);
    }

    const result = await readJson(path.join(output, 'result.json'));
    const discovery = await readJson(path.join(output, 'web-discovery.json'));
    scans.push({
      semantic: {
        browserRuntime: result.browserRuntime,
        pages: (result.pages || []).map(page => ({
          url:page.url,
          state:page.state,
          persona:page.persona,
          language:page.documentLanguage || null,
          direction:page.documentDirection || null,
          failedRequests:(page.failedRequests || []).map(item => ({
            url:item.url,
            status:item.status,
            method:item.method
          })).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))
        })).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))),
        discoveryRoutes:(discovery.routes || []).map(String).sort(),
        findingCodes:(result.findings || []).map(f => f.code).sort()
      },
      summary: result.summary
    });
  }

  const first = scans[0].semantic;
  const second = scans[1].semantic;
  const hasPath = fragment => first.pages.some(page => page.url.includes(fragment));
  const networkFailureObserved = first.pages.some(page =>
    page.failedRequests.some(item => Number(item.status) === 503 && String(item.url).includes('/api/fail'))
  );
  const authObserved = first.pages.some(page => page.url.includes('/auth') && page.state === 'auth-required');
  const forbiddenObserved = first.pages.some(page => page.url.includes('/forbidden') && page.state === 'forbidden');
  const redirectDiscovered = first.discoveryRoutes.some(url => url.includes('/redirect'));
  const rtlPage = first.pages.find(page => page.url.includes('/rtl'));
  const secretMarkers = [
    'SYNTHETIC-ACCESS-TOKEN-NOT-FOR-REAL-USE',
    'SYNTHETIC-PASSWORD-NOT-FOR-REAL-USE',
    'SYNTHETIC-ACCOUNT-NUMBER-0000000000',
    'synthetic.customer@example.test'
  ];

  async function containsAnySecret(dir) {
    async function walk(current) {
      const entries = await fs.readdir(current, {withFileTypes:true});
      for (const entry of entries) {
        const file = path.join(current, entry.name);
        if (entry.isDirectory()) {
          if (await walk(file)) return true;
          continue;
        }
        try {
          const raw = await fs.readFile(file);
          const text = raw.toString('utf8');
          if (secretMarkers.some(marker => text.includes(marker))) return true;
        } catch {}
      }
      return false;
    }
    return walk(dir);
  }

  const sensitiveEvidenceLeak = await containsAnySecret(path.join(temp, 'scan-0')) || await containsAnySecret(path.join(temp, 'scan-1'));
  browserEvidence.sensitiveEvidenceLeak = sensitiveEvidenceLeak;

  const cases = [
    {id:'static-html', status:(browserEvidence.static && first.discoveryRoutes.some(url => url.endsWith('/static'))) ? 'PASS' : 'FAIL', evidence:['/static']},
    {id:'spa-style-routing', status:browserEvidence.spa ? 'PASS' : 'FAIL', evidence:['/spa', '/spa/dashboard']},
    {id:'redirect-navigation', status:(browserEvidence.redirect && redirectDiscovered) ? 'PASS' : 'FAIL', evidence:['/redirect -> /static']},
    {id:'same-origin-read-only-api', status:(browserEvidence.api && first.pages.length > 0) ? 'PASS' : 'FAIL', evidence:['/api/status']},
    {id:'network-degradation', status:networkFailureObserved || browserEvidence.apiFailure ? 'PASS' : 'FAIL', evidence:['/api/fail HTTP 503']},
    {id:'auth-boundary', status:authObserved ? 'PASS' : 'FAIL', evidence:['/auth auth-required']},
    {id:'forbidden-boundary', status:forbiddenObserved ? 'PASS' : 'FAIL', evidence:['/forbidden forbidden']},
    {id:'rtl-locale', status:(browserEvidence.rtl?.lang === 'ar' && browserEvidence.rtl?.dir === 'rtl') ? 'PASS' : 'FAIL', evidence:['browser DOM lang=ar','browser DOM dir=rtl']},
    {id:'sensitive-payload-evidence-minimization', status:(browserEvidence.sensitiveFetch && !browserEvidence.sensitiveEvidenceLeak) ? 'PASS' : 'FAIL', evidence:['/sensitive fetches a secret-bearing response','secret markers absent from WITNESS scan output']},
    {id:'desktop-mobile-rtl-personas', status:new Set(first.pages.map(page => page.persona)).size >= 3 ? 'PASS' : 'FAIL', evidence:['guest','mobile/rtl/desktop execution']},
    {id:'repeatability', status:JSON.stringify(first) === JSON.stringify(second) ? 'PASS' : 'FAIL', evidence:['two semantic-equivalent scans']}
  ];

  const failed = cases.filter(item => item.status !== 'PASS');
  const report = {
    schema:'witness-compatibility-matrix.v1',
    status:failed.length ? 'FAIL' : 'PASS',
    environment:{
      platform:process.platform,
      arch:process.arch,
      node:process.versions.node,
      browserEvidence
    },
    cases,
    scans,
    limitation:'PASS means this declared behavior was measured in the Compatibility Lab. It does not prove universal compatibility with every website or system.'
  };

  await fs.writeFile(OUTPUT, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({
    schema:report.schema,
    status:report.status,
    cases:cases.length,
    failed:failed.map(item => item.id),
    output:OUTPUT
  }, null, 2));

  if (failed.length) process.exitCode = 1;
} finally {
  fixture.kill();
  try { fixture.stdin?.destroy(); } catch {}
  try { fixture.stdout?.destroy(); } catch {}
  try { fixture.stderr?.destroy(); } catch {}
  await fs.rm(temp,{recursive:true,force:true});
}
