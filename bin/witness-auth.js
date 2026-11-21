#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { issueManualOverride } from '../services/license-authority/manual-override.js';
import { createConfiguredAuthority } from '../services/license-authority/runtime.js';
import { createPostgresLicenseFulfillmentStore } from '../services/billing/postgres-fulfillment-store.js';
import { createLicenseFulfillmentService } from '../services/billing/fulfillment.js';
import { createLemonSqueezyCheckoutClientFromEnv } from '../services/billing/lemon-squeezy-checkout.js';
import { createResendLicenseDeliveryProviderFromEnv } from '../services/billing/resend-delivery.js';
import { createOwnerAuthorization, loadOwnerPublicKeys, readOwnerAuthorization } from '../src/owner-authorization.js';
import { startOwnerConsole } from '../src/owner-console.js';
import { witnessHome } from '../src/install-identity.js';
import { PERPETUAL_LICENSE_EXPIRES_AT } from '../src/commercial-config.js';

function arg(name, fallback = undefined) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

function usage() {
  console.log(`
WITNESS Authority Control

Usage:
  witness-auth issue --customer <id> --repo <normalized-url> --plan <plan> --expires <ISO|+30d> --owner-auth <grant.json> --owner-public-key <pem|json> --output <license.json>
  witness-auth issue --customer <id> --repo <normalized-url> --free --expires +30d --owner-auth <grant.json> --owner-public-key <pem|json> --output <license.json>
  witness-auth issue --customer <owner-id> --repo <normalized-url> --plan enterprise-shield --perpetual --addon protection-engine --owner-auth <grant.json> --owner-public-key <pem|json> --output <license.json>
  witness-auth grant --owner-key <private.pem> --subject <owner-id> --scope <scope> [--scope <scope>] [--kid <id>] [--ttl <seconds>] --output <grant.json>
  witness-auth console [--host 127.0.0.1] [--port 4318] [--owner-public-key <pem|json>]

grant signs a one-time Owner grant with the owner's private key, on the owner's machine, and does not print it.
Scopes: owner:read (the console overview, alone), checkout:create (a checkout link, alone),
license:deliver (retry a failed license email, alone), license:issue + manual-override (issuance), perpetual-license.
console starts the loopback-only owner console. It needs no customer license; every request needs its own grant.

Deployment:
  WITNESS_AUTHORITY_DATABASE_URL
  WITNESS_AUTHORITY_KEY_PEM (the signing key's PEM text) or WITNESS_AUTHORITY_KEY_FILE (its path), not both
  WITNESS_AUTHORITY_KEY_ID
  WITNESS_OWNER_PUBLIC_KEY / WITNESS_OWNER_PUBLIC_KEYS
Checkout links in the console (optional):
  WITNESS_LEMONSQUEEZY_API_KEY
  WITNESS_LEMONSQUEEZY_STORE_ID
  WITNESS_LEMONSQUEEZY_PRO_VARIANT_ID
  WITNESS_BILLING_MODE=rehearsal creates Lemon Squeezy test-mode links; the Authority key id must then start with rehearsal-.
Retrying a failed license email in the console (optional):
  WITNESS_EMAIL_PROVIDER=resend
  WITNESS_RESEND_API_KEY
  WITNESS_LICENSE_EMAIL_FROM
`);
  return 2;
}

function parseExpiry(raw) {
  if (!raw) throw new Error('Missing --expires or --perpetual.');
  if (raw === PERPETUAL_LICENSE_EXPIRES_AT) return raw;
  const match = /^\+(\d+)([mhd])$/.exec(raw);
  if (match) {
    const count = Number(match[1]);
    const unit = match[2];
    const milliseconds = unit === 'm' ? count * 60_000 : unit === 'h' ? count * 3_600_000 : count * 86_400_000;
    return new Date(Date.now() + milliseconds).toISOString();
  }
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) throw new Error('Invalid --expires value. Use +30d or an ISO timestamp.');
  return new Date(ms).toISOString();
}

function values(name) {
  const found = [];
  for (let i = 0; i < process.argv.length; i += 1) {
    if (process.argv[i] === name && process.argv[i + 1]) found.push(process.argv[i + 1]);
  }
  return found;
}

async function issue() {
  const customerId = arg('--customer');
  const repoUrl = arg('--repo');
  const plan = arg('--plan', 'free');
  const free = process.argv.includes('--free');
  const perpetual = process.argv.includes('--perpetual');
  const addOnIds = [];
  for (let i = 0; i < process.argv.length; i += 1) {
    if (process.argv[i] === '--addon' && process.argv[i + 1]) addOnIds.push(process.argv[i + 1]);
  }
  const ownerAuthFile = arg('--owner-auth', process.env.WITNESS_OWNER_AUTH_FILE);
  const ownerPublicKeyFile = arg('--owner-public-key', null);
  const output = arg('--output', './license.json');

  if (!customerId || !repoUrl || !ownerAuthFile) {
    throw new Error('issue requires --customer --repo --owner-auth.');
  }
  if (!perpetual && !arg('--expires')) throw new Error('issue requires --expires unless --perpetual is used.');
  if (perpetual && plan !== 'enterprise-shield') throw new Error('perpetual issuance requires --plan enterprise-shield.');

  const ownerAuthorization = await readOwnerAuthorization(ownerAuthFile);
  const ownerPublicKeys = await loadOwnerPublicKeys({filePath: ownerPublicKeyFile, kid: ownerAuthorization?.kid});
  const {authority, pool} = await createConfiguredAuthority();

  try {
    const result = await issueManualOverride({
      authority,
      ownerAuthorization,
      ownerPublicKeys,
      customerId,
      repoUrl,
      plan,
      expiresAt: perpetual ? PERPETUAL_LICENSE_EXPIRES_AT : parseExpiry(arg('--expires')),
      free,
      perpetual,
      addOnIds
    });

    await fs.writeFile(output, JSON.stringify(result.license, null, 2), {mode:0o600});
    console.log(JSON.stringify({
      ok: true,
      billingStatus: result.billingStatus,
      licenseId: result.licenseId,
      plan: result.plan,
      addOnIds: result.addOnIds,
      repoUrl: result.repoUrl,
      expiresAt: result.expiresAt,
      output
    }, null, 2));
    return 0;
  } finally {
    await pool.end();
  }
}

async function grant() {
  const keyFile = arg('--owner-key');
  const subject = arg('--subject');
  const output = arg('--output');
  const scopes = values('--scope');
  if (!keyFile || !subject || !output || !scopes.length) {
    throw new Error('grant requires --owner-key --subject --scope --output.');
  }
  const ttlRaw = arg('--ttl', '300');
  const envelope = createOwnerAuthorization({
    privateKey: await fs.readFile(keyFile, 'utf8'),
    kid: arg('--kid', process.env.WITNESS_OWNER_AUTH_KEY_ID || 'owner-default'),
    subject,
    scopes,
    ttlSeconds: /^\d+$/.test(ttlRaw) ? Number(ttlRaw) : Number.NaN
  });

  // Written once, mode 600; an existing file is never overwritten. The grant itself is not printed.
  try {
    await fs.writeFile(output, JSON.stringify(envelope, null, 2), {mode: 0o600, flag: 'wx'});
  } catch (error) {
    if (error?.code === 'EEXIST') throw new Error('Refusing to overwrite ' + output + '; a grant file is written once.');
    throw error;
  }
  console.log(JSON.stringify({
    ok: true,
    grantId: envelope.payload.grantId,
    subject,
    kid: envelope.kid,
    scopes: envelope.payload.scopes,
    expiresAt: envelope.payload.expiresAt,
    output
  }, null, 2));
  return 0;
}

async function ownerConsole() {
  const ownerPublicKeys = await loadOwnerPublicKeys({filePath: arg('--owner-public-key', null)});
  // Read before the database is opened: a malformed Lemon Squeezy or email setting stops the console.
  const checkoutClient = createLemonSqueezyCheckoutClientFromEnv();
  const deliveryProvider = createResendLicenseDeliveryProviderFromEnv();
  const {authority, pool} = await createConfiguredAuthority();
  try {
    const fulfillmentStore = createPostgresLicenseFulfillmentStore({pool});
    const started = await startOwnerConsole({
      host: arg('--host', '127.0.0.1'),
      port: Number(arg('--port', '4318')),
      authority,
      ownerPublicKeys,
      fulfillmentStore,
      // Preparing an activation signs nothing; the webhook issues the license once the payment is confirmed.
      // With the email settings the console also retries a failed license email; it never signs one.
      fulfillmentService: checkoutClient || deliveryProvider
        ? createLicenseFulfillmentService({authority, store: fulfillmentStore, deliveryProvider})
        : null,
      checkoutClient,
      logFile: path.join(witnessHome(), 'owner-console-log.jsonl')
    });
    console.log(JSON.stringify({ok: true, url: started.url, logFile: started.logFile, bind: 'loopback-only', checkout: checkoutClient ? checkoutClient.plans : null, licenseEmail: Boolean(deliveryProvider)}, null, 2));
    // The console keeps running until it is stopped.
    return null;
  } catch (error) {
    await pool.end().catch(() => {});
    throw error;
  }
}

async function main() {
  const command = process.argv[2];
  if (command === 'issue') return issue();
  if (command === 'grant') return grant();
  if (command === 'console') return ownerConsole();
  return usage();
}

main().then((code) => { if (code !== null) process.exit(code); }).catch((error) => {
  console.error(`WITNESS AUTH ERROR: ${error?.message || error}`);
  process.exit(String(error?.code || '').startsWith('OWNER_AUTH_') ? 14 : 2);
});
