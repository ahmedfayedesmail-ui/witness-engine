import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn, execFile} from 'node:child_process';
import {createServer} from 'node:net';
import {promisify} from 'node:util';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const requestedPort = Number(process.env.WITNESS_COMPAT_PORT || 0);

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
let proxyFixture = null;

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

  // Separately measure WITNESS against an explicitly authorized synthetic reverse-proxy target.
  // The fixture binds both edge and backend listeners to OS-assigned loopback ports.
  const proxyFixturePath = path.join(ROOT, 'fixtures', 'edge-proxy-csp', 'server.mjs');
  proxyFixture = spawn(process.execPath, [proxyFixturePath], {
    cwd: ROOT,
    env: {...process.env, PORT:'0', BACKEND_PORT:'0'},
    stdio:['ignore','pipe','pipe']
  });
  let proxyPort = null;
  let proxyOutput = '';
  await new Promise((resolve,reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for reverse-proxy fixture startup')), 10000);
    proxyFixture.stdout.on('data', chunk => {
      proxyOutput += String(chunk);
      const match = proxyOutput.match(/EDGE_READY\s+(\d+)/);
      if (match && !proxyPort) {
        proxyPort = Number(match[1]);
        clearTimeout(timer);
        resolve();
      }
    });
    proxyFixture.stderr.on('data', chunk => {
      const message = String(chunk);
      if (message.includes('EADDRINUSE')) {
        clearTimeout(timer);
        reject(new Error('Reverse-proxy fixture port conflict: ' + message));
      }
    });
    proxyFixture.once('error', error => {
      clearTimeout(timer);
      reject(error);
    });
    proxyFixture.once('exit', code => {
      if (code !== null && code !== 0) {
        clearTimeout(timer);
        reject(new Error('Reverse-proxy fixture exited before readiness: ' + code));
      }
    });
  });

  const proxyBase = 'http://127.0.0.1:' + proxyPort;
  await waitFor(proxyBase + '/');
  const proxyHome = await fetch(proxyBase + '/');
  const proxyCsp = proxyHome.headers.get('content-security-policy') || '';
  const proxyNosniff = proxyHome.headers.get('x-content-type-options') || '';
  const proxyApi = await fetch(proxyBase + '/api/state');
  let proxyApiPayload = null;
  if (proxyApi.headers.get('content-type')?.includes('application/json')) {
    proxyApiPayload = await proxyApi.json();
  }
  const proxyHttpOk = proxyHome.status === 200 &&
    proxyCsp.includes("script-src 'self'") &&
    proxyNosniff.toLowerCase() === 'nosniff' &&
    proxyApi.status === 200 &&
    proxyApiPayload?.status === 'ok';

  // Check the CSP-protected self-hosted script and same-origin backend request in a real browser.
  let proxyBrowserOk = false;
  let proxyDashboardOk = false;
  const {chromium: proxyChromium} = await import('playwright');
  const proxyBrowser = await proxyChromium.launch({headless:true});
  try {
    const proxyPage = await proxyBrowser.newPage();
    await proxyPage.goto(proxyBase + '/', {waitUntil:'domcontentloaded'});
    await proxyPage.waitForFunction(
      () => document.body.dataset.witness === 'csp-external-script' && document.body.dataset.state === 'ok',
      null,
      {timeout:5000}
    );
    proxyBrowserOk = true;

    const dashboardNavigationPromise = proxyPage.waitForNavigation({waitUntil:'domcontentloaded'});
    await proxyPage.locator('a[href="/dashboard"]').click();
    const dashboardNavigation = await dashboardNavigationPromise;
    await proxyPage.waitForFunction(
      () => location.pathname === '/dashboard' &&
        document.body.dataset.witness === 'csp-external-script' &&
        document.body.dataset.state === 'ok',
      null,
      {timeout:5000}
    );
    proxyDashboardOk = Boolean(
      dashboardNavigation &&
      dashboardNavigation.status() === 200 &&
      new URL(proxyPage.url()).pathname === '/dashboard'
    );
  } finally {
    await proxyBrowser.close();
  }

  const proxyGrantPath = path.join(temp, 'reverse-proxy-grant.json');
  const proxyGrantRun = await runCommand(process.execPath, [
    path.join(ROOT, 'bin', 'witness.js'), 'target', 'authorize-local',
    '--url', proxyBase, '--repo', ROOT, '--output', proxyGrantPath
  ], {cwd:ROOT});
  if (proxyGrantRun.code !== 0) {
    throw new Error('Could not create exact-origin reverse-proxy authorization: ' + proxyGrantRun.stderr);
  }

  const proxyScanOutput = path.join(temp, 'reverse-proxy-scan');
  const proxyScan = await runCommand(process.execPath, [
    path.join(ROOT, 'bin', 'witness.js'), 'scan',
    '--url', proxyBase + '/',
    '--grant', proxyGrantPath,
    '--license', path.join(licenseDir, 'license.json'),
    '--license-public-key', path.join(licenseDir, 'public.pem'),
    '--allow-private-origin',
    '--personas', 'guest',
    '--max-pages', '4',
    '--output', proxyScanOutput
  ], {cwd:ROOT});
  let proxyResult = null;
  let proxyDiscovery = null;
  let proxyRoutes = [];
  if ([0,10].includes(proxyScan.code)) {
    proxyResult = await readJson(path.join(proxyScanOutput, 'result.json'));
    proxyDiscovery = await readJson(path.join(proxyScanOutput, 'web-discovery.json'));
    proxyRoutes = (proxyDiscovery.routes || []).map(String).sort();
  }
  const proxyScanOk = [0,10].includes(proxyScan.code) &&
    Number(proxyResult?.summary?.pagesVisited || 0) > 0 &&
    Number(proxyResult?.summary?.routesDiscovered || 0) > 0 &&
    Number(proxyResult?.summary?.confirmedFindings || 0) === 0 &&
    proxyRoutes.some(route => route === proxyBase || route === proxyBase + '/');
  const reverseProxyCaseStatus = proxyHttpOk && proxyBrowserOk && proxyDashboardOk && proxyScanOk ? 'PASS' : 'FAIL';

  async function sha256File(filePath) {
    const content = await fs.readFile(filePath);
    return crypto.createHash('sha256').update(content).digest('hex');
  }
  async function optionalSha256File(filePath) {
    try { return await sha256File(filePath); } catch { return null; }
  }
  const reverseProxyResultSha256 = await optionalSha256File(path.join(proxyScanOutput, 'result.json'));
  const reverseProxyManifestSha256 = await optionalSha256File(path.join(proxyScanOutput, 'manifest.json'));
  const reverseProxyAuthorizationSha256 = await sha256File(proxyGrantPath);
  const reverseProxyMeasurement = {
    id:'reverse-proxy-csp',
    status:reverseProxyCaseStatus,
    targetUrl:proxyBase,
    targetRepositoryFullName:process.env.GITHUB_REPOSITORY || null,
    targetCommit:process.env.GITHUB_SHA || null,
    witnessCommit:process.env.GITHUB_SHA || null,
    githubRunId:process.env.GITHUB_RUN_ID || null,
    authorizationScope:'ephemeral local grant bound to this exact loopback origin and repository root; read-only guest scan',
    httpStatus:proxyHome.status,
    strictCsp:proxyCsp.includes("script-src 'self'"),
    contentTypeOptionsNosniff:proxyNosniff.toLowerCase() === 'nosniff',
    backendForwarding:{status:proxyApi.status,payload:proxyApiPayload,passed:proxyApi.status === 200 && proxyApiPayload?.status === 'ok'},
    browserExecution:{selfHostedScriptLoaded:proxyBrowserOk,dashboardNavigation:proxyDashboardOk},
    scanner:{exitCode:proxyScan.code,summary:proxyResult?.summary || null,discoveredRoutes:proxyRoutes},
    evidenceSha256:reverseProxyResultSha256,
    manifestSha256:reverseProxyManifestSha256,
    authorizationSha256:reverseProxyAuthorizationSha256
  };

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
    {id:'repeatability', status:JSON.stringify(first) === JSON.stringify(second) ? 'PASS' : 'FAIL', evidence:['two semantic-equivalent scans']},
    {id:'reverse-proxy-csp', status:reverseProxyCaseStatus, evidence:['strict CSP and nosniff headers','same-origin backend forwarding','browser script/API execution under CSP','browser navigation to /dashboard with the CSP-protected script and API re-executed','WITNESS read-only guest scan with discovered root route and positive route count on exact authorized loopback origin']}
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
    measurements:{reverseProxyCsp:reverseProxyMeasurement},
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
  proxyFixture?.kill();
  if (proxyFixture) {
    try { proxyFixture.stdin?.destroy(); } catch {}
    try { proxyFixture.stdout?.destroy(); } catch {}
    try { proxyFixture.stderr?.destroy(); } catch {}
  }
  fixture.kill();
  try { fixture.stdin?.destroy(); } catch {}
  try { fixture.stdout?.destroy(); } catch {}
  try { fixture.stderr?.destroy(); } catch {}
}
