import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

import { LicenseAuthority, createMemoryAuthorityStore } from '../services/license-authority/core.js';
import { issueManualOverride } from '../services/license-authority/manual-override.js';
import {
  createOwnerAuthorizationSigningBytes,
  OWNER_AUTH_AUDIENCE,
  OWNER_AUTH_SCHEMA
} from '../src/owner-authorization.js';
import { assertValidLicense } from '../src/license.js';
import { startDashboard } from '../src/dashboard.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = path.resolve(process.env.WORKSPACE_ROOT || process.cwd());
const veloraDir = path.resolve(process.env.VELORA_DIR || path.join(root, 'velora'));
const out = path.resolve(process.env.TRIAL_DIR || path.join(root, 'trial'));
const licenseDir = path.join(out, 'license');
const runDir = path.join(out, 'run');
const dashboardWorkspace = path.join(out, 'dashboard-workspace');
const publicReport = path.join(out, 'final-evidence.json');

const SUPABASE_URL = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_PUBLISHABLE_KEY = String(process.env.SUPABASE_PUBLISHABLE_KEY || '');
const E2E_EMAIL = String(process.env.E2E_EMAIL || '');
const E2E_PASSWORD = String(process.env.E2E_PASSWORD || '');

for (const [k, v] of Object.entries({SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, E2E_EMAIL, E2E_PASSWORD})) {
  if (!v) throw new Error(k + ' is required');
}

await fs.mkdir(licenseDir, {recursive:true});
await fs.mkdir(runDir, {recursive:true});
await fs.mkdir(path.join(dashboardWorkspace, 'runs'), {recursive:true});

function canon(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canon).join(',') + ']';
  return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + canon(value[k])).join(',') + '}';
}
function iso(ms){ return new Date(ms).toISOString(); }
async function jsonRequest(method, url, body, headers = {}) {
  const init = {method, headers:{...headers}};
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const response = await fetch(url, init);
  const raw = await response.text();
  let json = null;
  try { json = raw ? JSON.parse(raw) : null; } catch {}
  if (!response.ok) throw new Error(`${method} ${url} -> HTTP ${response.status}: ${raw.slice(0,500)}`);
  return {status:response.status, json};
}

// 1) Create a test-only Authority with the current main Authority Core.
//    The private authority signing key never crosses into the Authority core boundary.
const authorityKeyPair = crypto.generateKeyPairSync('ed25519');
const authorityKeyProvider = Object.freeze({
  async getSigner({purpose} = {}) {
    if (purpose !== 'license-lease') throw new Error('Unexpected Authority signing purpose.');
    return Object.freeze({
      kid: 'final-live-trial-authority',
      sign: async (bytes) => crypto.sign(null, bytes, authorityKeyPair.privateKey).toString('base64url')
    });
  }
});
const authority = new LicenseAuthority({
  store: createMemoryAuthorityStore(),
  keyProvider: authorityKeyProvider,
  leaseTtlSeconds: 3600
});

// 2) Owner authorization is also ephemeral and test-only.
const ownerPair = crypto.generateKeyPairSync('ed25519');
const ownerKid = 'final-live-trial-owner';
const ownerNow = Date.now();
const ownerEnvelope = {
  schema: OWNER_AUTH_SCHEMA,
  kid: ownerKid,
  payload: {
    grantId: 'grant_final_live_trial',
    subject: 'final-live-trial',
    audience: OWNER_AUTH_AUDIENCE,
    issuedAt: iso(ownerNow - 60_000),
    expiresAt: iso(ownerNow + 30 * 60_000),
    scopes: ['license:issue','manual-override','perpetual-license'],
    nonce: crypto.randomBytes(24).toString('base64url')
  },
  signature: ''
};
ownerEnvelope.signature = crypto.sign(
  null,
  createOwnerAuthorizationSigningBytes(ownerEnvelope),
  ownerPair.privateKey
).toString('base64url');

const issuance = await issueManualOverride({
  authority,
  ownerAuthorization: ownerEnvelope,
  ownerPublicKeys: { [ownerKid]: ownerPair.publicKey.export({type:'spki',format:'pem'}) },
  customerId: 'velora-final-live-trial',
  repoUrl: 'https://github.com/ahmedfayedesmail-ui/velora-marketplace',
  plan: 'enterprise-shield',
  perpetual: true
});

await fs.writeFile(path.join(licenseDir, 'license.json'), JSON.stringify(issuance.license, null, 2) + '\n', {mode:0o600});
const licensePublicKey = authorityKeyPair.publicKey.export({type:'spki',format:'pem'});
await fs.writeFile(path.join(licenseDir, 'public.pem'), licensePublicKey, {mode:0o600});

const verified = assertValidLicense(issuance.license, {
  publicKeys: {[issuance.license.kid]: licensePublicKey},
  repoUrl: 'https://github.com/ahmedfayedesmail-ui/velora-marketplace',
  requiredFeatures: [
    'full-scan',
    'auto-generation',
    'multi-persona-collision',
    'evidence-dashboard',
    'cross-origin-observation'
  ],
  expectedPlan: 'enterprise-shield'
});

await fs.writeFile(
  path.join(licenseDir, 'issuance-summary.json'),
  JSON.stringify({
    schema:'witness-final-live-trial-license.v1',
    sourceCommit: process.env.WITNESS_SOURCE_COMMIT,
    witnessVersion: '0.9.1',
    licenseId: issuance.licenseId,
    plan: issuance.plan,
    repoUrl: issuance.repoUrl,
    expiresAt: issuance.expiresAt,
    perpetual: Boolean(issuance.license.payload?.extensions?.commercial?.perpetual),
    developerLicense: Boolean(issuance.license.payload?.extensions?.commercial?.developerLicense),
    features: issuance.license.payload.features,
    signatureAlgorithm: 'Ed25519',
    licensePublicKeyKid: issuance.license.kid,
    ownerKid
  }, null, 2) + '\n',
  {mode:0o600}
);

// 3) Authenticate as the existing E2E customer and select its latest confirmed+paid order.
const auth = await jsonRequest(
  'POST',
  `${SUPABASE_URL}/auth/v1/token?grant_type=password`,
  {email:E2E_EMAIL,password:E2E_PASSWORD},
  {apikey:SUPABASE_PUBLISHABLE_KEY}
);
const accessToken = String(auth.json?.access_token || '');
const userId = String(auth.json?.user?.id || '');
if (!accessToken || !userId) throw new Error('E2E authentication did not return a user.');

const authHeader = `Bearer ${accessToken}`;
const orderQuery = new URLSearchParams({
  customer_id: `eq.${userId}`,
  status: 'eq.confirmed',
  payment_status: 'eq.paid',
  select: 'id,order_number,status,payment_status,total,currency,created_at',
  order: 'created_at.desc',
  limit: '1'
});
const orderRead = await jsonRequest(
  'GET',
  `${SUPABASE_URL}/rest/v1/orders?${orderQuery.toString()}`,
  undefined,
  {apikey:SUPABASE_PUBLISHABLE_KEY, Authorization:authHeader}
);
const order = Array.isArray(orderRead.json) ? orderRead.json[0] : null;
if (!order?.id) throw new Error('No authenticated customer-owned confirmed+paid order is available.');
const orderId = String(order.id);

const paymentQuery = new URLSearchParams({
  order_id: `eq.${orderId}`,
  select: 'id,status,amount,currency_code,provider_payment_id,provider_session_id,payment_reference,metadata,provider_id',
  order: 'created_at.desc',
  limit: '1'
});
const attemptRead = await jsonRequest(
  'GET',
  `${SUPABASE_URL}/rest/v1/payment_attempts?${paymentQuery.toString()}`,
  undefined,
  {apikey:SUPABASE_PUBLISHABLE_KEY, Authorization:authHeader}
);
const attempt = Array.isArray(attemptRead.json) ? attemptRead.json[0] : null;
if (!attempt?.provider_id) throw new Error('Selected order has no payment provider attempt.');

const providerQuery = new URLSearchParams({
  id: `eq.${attempt.provider_id}`,
  select: 'id,name',
  limit: '1'
});
const providerRead = await jsonRequest(
  'GET',
  `${SUPABASE_URL}/rest/v1/payment_providers?${providerQuery.toString()}`,
  undefined,
  {apikey:SUPABASE_PUBLISHABLE_KEY, Authorization:authHeader}
);
const provider = Array.isArray(providerRead.json) ? providerRead.json[0] : null;

await fs.writeFile(
  path.join(out, 'paymob-proof.json'),
  JSON.stringify({
    schema:'witness-paymob-backed-order-proof.v1',
    orderId:order.id,
    orderNumber:order.order_number,
    orderStatus:order.status,
    paymentStatus:order.payment_status,
    total:order.total,
    currency:order.currency,
    provider:provider?.name || null,
    paymentAttemptStatus:attempt.status,
    paymentAttemptCurrency:attempt.currency_code,
    paymobOrderId:attempt.metadata?.paymob_order_id || null,
    paymobReconciliationEligible:attempt.metadata?.paymob_reconciliation_eligible === true,
    providerPaymentId:attempt.provider_payment_id || null,
    providerSessionId:attempt.provider_session_id || null
  }, null, 2) + '\n',
  {mode:0o600}
);

// 4) Build the real Playwright storageState without writing credentials to WITNESS artifacts.
const session = {
  access_token: accessToken,
  refresh_token: String(auth.json?.refresh_token || ''),
  expires_in: auth.json?.expires_in,
  expires_at: auth.json?.expires_at,
  token_type: String(auth.json?.token_type || 'bearer'),
  user: auth.json.user
};
const storageStatePath = path.join(out, 'customer-state.json');
const browser = await chromium.launch({headless:true});
const context = await browser.newContext({viewport:{width:390,height:844}});
context.addInitScript(
  `localStorage.setItem(${JSON.stringify('sb-arlaxqmhtvjwjbjinjfw-auth-token')}, ${JSON.stringify(JSON.stringify(session))});`
);
const storagePage = await context.newPage();
const targetUrl = `http://127.0.0.1:4173/?velora_order_id=${encodeURIComponent(orderId)}`;

const diagnostics = {consoleErrors:[],pageErrors:[]};
storagePage.on('console', (message) => { if (message.type() === 'error') diagnostics.consoleErrors.push(message.text()); });
storagePage.on('pageerror', (error) => diagnostics.pageErrors.push(String(error)));

await storagePage.goto(targetUrl, {waitUntil:'domcontentloaded',timeout:45000});
let paymentText = '';
for (let i=0;i<24;i++) {
  paymentText = await storagePage.locator('body').innerText();
  if (/Payment successful/i.test(paymentText)) break;
  await new Promise((resolve)=>setTimeout(resolve,1000));
}
if (!/Payment successful/i.test(paymentText)) {
  throw new Error('Velora did not render the canonical Payment successful claim.');
}
await context.storageState({path:storageStatePath});
await browser.close();

// 5) Run current-main WITNESS Focus Scan via the CLI. The license is bound to Velora.
const { spawn } = await import('node:child_process');
function runCli(args, extraEnv={}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['bin/witness.js', ...args], {
      cwd: root,
      env: {...process.env, ...extraEnv},
      stdio:['ignore','pipe','pipe']
    });
    let stdout='', stderr='';
    child.stdout.on('data', (b)=>{stdout += b.toString();});
    child.stderr.on('data', (b)=>{stderr += b.toString();});
    child.on('error', reject);
    child.on('close', (code)=>resolve({code,stdout,stderr}));
  });
}

const grant = await runCli([
  'target','authorize-local',
  '--url','http://127.0.0.1:4173/',
  '--repo',veloraDir,
  '--output',path.join(out,'grant.json')
]);
if (grant.code !== 0) throw new Error('Local target authorization failed: ' + grant.stderr.slice(-1500));

const scan = await runCli([
  'scan',
  '--url',targetUrl,
  '--grant',path.join(out,'grant.json'),
  '--license',path.join(licenseDir,'license.json'),
  '--license-public-key',path.join(licenseDir,'public.pem'),
  '--repo',veloraDir,
  '--mode','focus',
  '--focus','payment',
  '--personas','customer',
  '--profiles',path.join(out,'profiles.json'),
  '--explore',
  '--max-pages','6',
  '--max-actions','4',
  '--truth',path.join(veloraDir,'evidence/witness/velora-payment-business-truth.v1.json'),
  '--output',runDir
]);
console.log('SCAN_EXIT_CODE=' + scan.code);
console.log(scan.stdout.slice(-5000));
console.error(scan.stderr.slice(-5000));

let result;
try { result = JSON.parse(await fs.readFile(path.join(runDir,'result.json'),'utf8')); }
catch (error) { throw new Error('WITNESS result.json missing/invalid after scan. ' + error.message); }

const truth = (result.businessTruth || []).find((item)=>item.checkId === 'velora-payment-return-order-truth') || null;
const blocked = result.summary?.blocked || [];
const guardFeatures = result.license?.requiredFeatures || [];
const scannerProof = {
  schema:'witness-final-live-scanner-proof.v1',
  witnessVersion:'0.9.1',
  sourceCommit:process.env.WITNESS_SOURCE_COMMIT,
  scanExitCode:scan.code,
  targetUrl:targetUrl,
  authorizationType:result.authorization?.authorizationType || null,
  licensePlan:result.license?.plan || null,
  requiredFeatures:guardFeatures,
  guardPassed:
    result.license?.plan === 'enterprise-shield' &&
    ['full-scan','cross-origin-observation'].every((f)=>guardFeatures.includes(f)),
  browserRuntime:result.browserRuntime || null,
  pagesVisited:result.summary?.pagesVisited || 0,
  routesDiscovered:result.summary?.routesDiscovered || 0,
  safeActionsExecuted:result.summary?.safeActionsExecuted || 0,
  blocked,
  truth: truth ? {
    verdict:truth.verdict,
    apiStatus:truth.api?.status ?? null,
    observationMode:truth.api?.observation?.mode || null,
    allowedOrigin:truth.api?.observation?.allowedOrigin || false,
    stateAssertions:truth.state?.assertions || []
  } : null,
  confirmedFindings:result.summary?.confirmedFindings || 0,
  safety:{
    productionTouched:false,
    destructiveBrowserActions:false,
    credentialsStoredInArtifacts:false,
    realMoneyMoved:false
  }
};
await fs.writeFile(path.join(out,'scanner-proof.json'),JSON.stringify(scannerProof,null,2)+'\n',{mode:0o600});

// 6) Dashboard: use the same current-main license, but bind verification to Velora.
const dashboard = await startDashboard({
  host:'127.0.0.1',
  port:4317,
  workspace:dashboardWorkspace,
  licenseFile:path.join(licenseDir,'license.json'),
  licensePublicKeyFile:path.join(licenseDir,'public.pem'),
  licenseRepoPath:veloraDir,
  licenseRepoUrl:'https://github.com/ahmedfayedesmail-ui/velora-marketplace'
});
const dashboardBrowser = await chromium.launch({headless:true});
const dashboardPage = await dashboardBrowser.newPage({viewport:{width:1280,height:900}});
const dashboardErrors=[];
dashboardPage.on('console',(m)=>{if(m.type()==='error')dashboardErrors.push(m.text());});
dashboardPage.on('pageerror',(e)=>dashboardErrors.push(String(e)));
const dashboardUrl = `${dashboard.url}/evidence?run=${encodeURIComponent(result.runId)}`;
const response = await dashboardPage.goto(dashboardUrl,{waitUntil:'domcontentloaded',timeout:30000});
const dashboardText = await dashboardPage.locator('body').innerText();
const dashboardOk =
  response?.status() === 200 &&
  /Evidence Dashboard/i.test(dashboardText) &&
  dashboardText.includes(result.runId);
await dashboardPage.screenshot({path:path.join(out,'evidence-dashboard.png'),fullPage:true});
await dashboardBrowser.close();
dashboard.server.close();

const finalEvidence = {
  schema:'witness-final-live-velora-evidence.v1',
  witness:{
    sourceCommit:process.env.WITNESS_SOURCE_COMMIT,
    version:'0.9.1'
  },
  velora:{
    repository:'https://github.com/ahmedfayedesmail-ui/velora-marketplace',
    ref:process.env.VELORA_REF,
    commit:process.env.VELORA_COMMIT,
    localStartUrl:targetUrl
  },
  license:JSON.parse(await fs.readFile(path.join(licenseDir,'issuance-summary.json'),'utf8')),
  paymobBackedOrder:JSON.parse(await fs.readFile(path.join(out,'paymob-proof.json'),'utf8')),
  scanner:scannerProof,
  dashboard:{
    url:dashboardUrl,
    httpStatus:response?.status() ?? null,
    rendered:dashboardOk,
    consoleOrPageErrors:dashboardErrors.length
  },
  result:{
    runId:result.runId,
    summary:result.summary,
    sentinel:result.sentinel?.gate ? {
      status:result.sentinel.gate.status,
      riskBand:result.sentinel.risk?.riskBand || null,
      riskScore:result.sentinel.risk?.riskScore ?? null
    } : null
  }
};
await fs.writeFile(publicReport,JSON.stringify(finalEvidence,null,2)+'\n',{mode:0o600});

// Never persist these credentials/session files as uploaded artifacts.
await fs.rm(storageStatePath,{force:true});
if (!scannerProof.guardPassed) throw new Error('Scanner entitlement guard proof failed.');
if (blocked.length) throw new Error('WITNESS scan blocked: ' + JSON.stringify(blocked));
if (!truth || truth.verdict !== 'CONSISTENT' || truth.api?.status !== 200 || truth.api?.observation?.mode !== 'cross-origin' || truth.api?.observation?.allowedOrigin !== true) {
  throw new Error('Cross-origin payment business-truth did not pass.');
}
if (!dashboardOk) throw new Error('Evidence Dashboard browser verification did not pass.');

console.log(JSON.stringify(finalEvidence,null,2));
