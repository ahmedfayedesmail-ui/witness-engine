import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

import { createConfiguredAuthority } from '../services/license-authority/runtime.js';
import { loadLiveBillingConfig, createSafeLiveActivationSummary, assertNoLiveSecretsReturned } from '../services/billing/live-activation-gate.js';
import { readPublicProof, verifyPublicProof } from '../src/public-proof-feed.js';
import { COMMERCIAL_CURRENCY, COMMERCIAL_PLANS, COMMERCIAL_ADDONS } from '../src/commercial-config.js';
import { verifyLemonSqueezyLiveConfiguration } from '../services/billing/lemon-squeezy-live-preflight.js';
import { verifyAuthorityDatabaseForPreflight } from '../services/billing/authority-preflight.js';

const root = path.resolve(process.cwd());

function parseDotEnv(text) {
  const env = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    env[match[1]] = value;
  }
  return env;
}

async function loadEnv() {
  const file = process.env.WITNESS_PREFLIGHT_ENV_FILE || path.join(root, '.env.production');
  try { return {...parseDotEnv(await fs.readFile(file, 'utf8')), ...process.env}; }
  catch { return {...process.env}; }
}

async function fetchHttps(url, label) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') throw new Error(label + ' must use HTTPS.');
  const response = await fetch(parsed, {redirect: 'error'});
  const body = await response.text();
  if (!response.ok) throw new Error(label + ' returned HTTP ' + response.status + '.');
  return {label, status: response.status, origin: parsed.origin, path: parsed.pathname, body};
}

function requireUrl(env, name, strict) {
  if (strict && !env[name]) throw new Error('--strict requires ' + name + '.');
  return env[name] || null;
}

async function verifyBillingHealth(url) {
  const response = await fetchHttps(url, 'Billing health');
  let payload;
  try { payload = JSON.parse(response.body); } catch { throw new Error('Billing health endpoint must return JSON.'); }
  if (payload.ok !== true) throw new Error('Billing health endpoint did not report ok=true.');
  if (payload.billingMode && payload.billingMode !== 'live') throw new Error('Billing health endpoint did not report live mode.');
  if (payload.authority && payload.authority.reachable === false) throw new Error('Billing health reports Authority unreachable.');
  if (payload.leaseOrchestration && payload.leaseOrchestration.ready === false) throw new Error('Billing health reports lease orchestration not ready.');
  return {label: response.label, status: response.status, origin: response.origin, path: response.path, ok: true, reported: {billingMode: payload.billingMode || null, authorityReachable: payload.authority?.reachable ?? null, leaseReady: payload.leaseOrchestration?.ready ?? null}};
}

const env = await loadEnv();
const liveConfig = loadLiveBillingConfig({env});
const safeSummary = assertNoLiveSecretsReturned(createSafeLiveActivationSummary(liveConfig));
const strict = process.argv.includes('--strict');

const report = {
  contract: 'witness-post-launch-preflight.v1',
  ok: true,
  checks: {
    liveConfiguration: safeSummary,
    authorityDatabase: null,
    publicSite: null,
    publicProof: null,
    billingHealth: null,
    lemonSqueezyLiveConfiguration: null,
    lemonSqueezyWebhookEndpoint: null
  },
  limitations: [
    'This preflight does not create a charge or perform a real-money transaction.',
    'HTTP reachability of a webhook endpoint does not prove that a provider has delivered a signed live callback.',
    'Provider-delivered live webhook evidence requires a provider-side event plus application-side receipt and verification evidence.'
  ]
};

const commercialVariantSpecs = [
  {
    id: liveConfig.secretValues.lemonSqueezyProVariantId,
    priceMinor: Math.round(COMMERCIAL_PLANS.pro.priceUsd * 100),
    isSubscription: true,
    label: 'Pro'
  },
  {
    id: liveConfig.secretValues.lemonSqueezyEnterpriseVariantId,
    priceMinor: Math.round(COMMERCIAL_PLANS['enterprise-shield'].priceUsd * 100),
    isSubscription: true,
    label: 'Enterprise Shield'
  },
  {
    id: liveConfig.secretValues.lemonSqueezyEnterpriseProtectionVariantId,
    priceMinor: Math.round(COMMERCIAL_ADDONS['protection-engine'].priceUsd * 100),
    isSubscription: false,
    label: 'Protection Engine'
  }
];

report.checks.lemonSqueezyLiveConfiguration = await verifyLemonSqueezyLiveConfiguration({
  apiKey: liveConfig.secretValues.lemonSqueezyApiKey,
  storeId: liveConfig.secretValues.lemonSqueezyStoreId,
  variantSpecs: commercialVariantSpecs,
  expectedCurrency: COMMERCIAL_CURRENCY
});

const runtime = await createConfiguredAuthority({
  databaseUrl: liveConfig.secretValues.authorityDatabaseUrl,
  keyPath: liveConfig.secretValues.authorityKeyFile,
  kid: liveConfig.secretValues.authorityKeyId
});
try {
  report.checks.authorityDatabase = await verifyAuthorityDatabaseForPreflight({
    pool: runtime.pool,
    expectedRole: liveConfig.authority.expectedDbRole
  });
} finally {
  await runtime.pool.end();
}

const siteUrl = requireUrl(env, 'WITNESS_PUBLIC_SITE_URL', strict);
if (siteUrl) {
  const site = await fetchHttps(siteUrl, 'Public site');
  report.checks.publicSite = {label: site.label, status: site.status, origin: site.origin, path: site.path};
}

const proofFile = env.WITNESS_PUBLIC_PROOF_FILE || null;
const proofUrl = env.WITNESS_PUBLIC_PROOF_URL || null;
const proofKeyFile = env.WITNESS_PUBLIC_PROOF_PUBLIC_KEY_FILE || null;
const proofKeyInline = env.WITNESS_PUBLIC_PROOF_PUBLIC_KEY || null;
if (strict && !(proofFile || proofUrl)) throw new Error('--strict requires WITNESS_PUBLIC_PROOF_FILE or WITNESS_PUBLIC_PROOF_URL.');
if (proofFile || proofUrl) {
  let proof;
  if (proofFile) proof = await readPublicProof(path.resolve(root, proofFile));
  else {
    const response = await fetchHttps(proofUrl, 'Public proof');
    proof = JSON.parse(response.body);
  }
  if (!proofKeyFile && !proofKeyInline) throw new Error('Public proof verification requires WITNESS_PUBLIC_PROOF_PUBLIC_KEY_FILE or WITNESS_PUBLIC_PROOF_PUBLIC_KEY.');
  const publicKey = proofKeyFile ? await fs.readFile(path.resolve(root, proofKeyFile), 'utf8') : proofKeyInline.replace(/\\n/g, '\n');
  const verification = verifyPublicProof(proof, {publicKeys: publicKey});
  if (!verification.valid) throw new Error('Public proof verification failed: ' + verification.reason);
  report.checks.publicProof = {verified: true, schema: proof.schema, sourceRunId: proof.source?.runId || null, metrics: proof.metrics};
}

const billingHealthUrl = requireUrl(env, 'WITNESS_BILLING_HEALTH_URL', strict);
if (billingHealthUrl) report.checks.billingHealth = await verifyBillingHealth(billingHealthUrl);

const lemonSqueezyWebhookUrl = requireUrl(env, 'WITNESS_LEMONSQUEEZY_WEBHOOK_HEALTH_URL', strict);
if (lemonSqueezyWebhookUrl) {
  const result = await fetchHttps(lemonSqueezyWebhookUrl, 'Lemon Squeezy webhook');
  report.checks.lemonSqueezyWebhookEndpoint = {label: result.label, status: result.status, origin: result.origin, path: result.path};
}

console.log(JSON.stringify(report, null, 2));