#!/usr/bin/env node
import fs from 'node:fs/promises';
import { issueManualOverride } from '../services/license-authority/manual-override.js';
import { createConfiguredAuthority } from '../services/license-authority/runtime.js';
import { loadOwnerPublicKeys, readOwnerAuthorization } from '../src/owner-authorization.js';
import { PERPETUAL_LICENSE_EXPIRES_AT } from '../src/commercial-config.js';
import { buildCustomerLicenseMessage } from '../src/license-delivery.js';
import { createResendLicenseDeliveryProvider } from '../services/billing/resend-delivery.js';

function arg(name, fallback = undefined) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

function usage() {
  console.log(`
WITNESS Authority Control

Usage:
  witness-auth issue --customer <id> --repo <normalized-url> --plan <plan> --expires <ISO|+30d> --owner-auth <grant.json> --owner-public-key <pem|json> --output <license.json> [--customer-email <email> --send-email]
  witness-auth issue --customer <id> --repo <normalized-url> --free --expires +30d --owner-auth <grant.json> --owner-public-key <pem|json> --output <license.json>
  witness-auth issue --customer <owner-id> --repo <normalized-url> --plan enterprise-shield --perpetual --addon protection-engine --owner-auth <grant.json> --owner-public-key <pem|json> --output <license.json>

Deployment:
  WITNESS_AUTHORITY_DATABASE_URL
  WITNESS_AUTHORITY_KEY_FILE
  WITNESS_AUTHORITY_KEY_ID
  WITNESS_OWNER_PUBLIC_KEY / WITNESS_OWNER_PUBLIC_KEYS
  WITNESS_EMAIL_PROVIDER=resend
  WITNESS_RESEND_API_KEY=<server-side secret>
  WITNESS_LICENSE_EMAIL_FROM=WITNESS Engine <licensing@witness-engine.com>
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

async function main() {
  if (process.argv[2] !== 'issue') return usage();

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
  const customerEmail = arg('--customer-email', null);
  const sendEmail = process.argv.includes('--send-email');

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

    let delivery = null;
    if (sendEmail) {
      if (!customerEmail) {
        throw new Error('--send-email requires --customer-email <email>.');
      }
      if (String(process.env.WITNESS_EMAIL_PROVIDER || '').toLowerCase() !== 'resend') {
        throw new Error('--send-email requires WITNESS_EMAIL_PROVIDER=resend.');
      }
      const deliveryProvider = createResendLicenseDeliveryProvider({
        apiKey: process.env.WITNESS_RESEND_API_KEY,
        from: process.env.WITNESS_LICENSE_EMAIL_FROM
      });
      const message = buildCustomerLicenseMessage({
        license: result.license,
        customerEmail
      });
      delivery = await deliveryProvider.send({
        deliveryId: 'witness-manual-license:' + result.licenseId,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        license: result.license,
        activationId: 'manual:' + result.licenseId,
        attachments: [message.attachment]
      });
    }

    console.log(JSON.stringify({
      ok: true,
      billingStatus: result.billingStatus,
      licenseId: result.licenseId,
      plan: result.plan,
      addOnIds: result.addOnIds,
      repoUrl: result.repoUrl,
      expiresAt: result.expiresAt,
      output,
      delivery
    }, null, 2));
    return 0;
  } finally {
    await pool.end();
  }
}

main().then((code) => process.exit(code)).catch((error) => {
  console.error(`WITNESS AUTH ERROR: ${error?.message || error}`);
  process.exit(String(error?.code || '').startsWith('OWNER_AUTH_') ? 14 : 2);
});
