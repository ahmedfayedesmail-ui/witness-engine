import { COMMERCIAL_PLANS } from './commercial-config.js';
import { WITNESS_SUPPORT_EMAIL } from './license-support.js';

export const LICENSE_CUSTOMER_MESSAGE_CONTRACT = 'witness-customer-license-delivery.v1';

function fail(message) {
  throw new TypeError(message);
}

function assertString(value, name, max = 2048) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    fail(name + ' must be a non-empty bounded string.');
  }
  return value.trim();
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatPlan(plan) {
  const config = COMMERCIAL_PLANS[plan];
  return config?.displayName || plan;
}

function assertHttpsUrl(value, name) {
  const raw = assertString(value, name, 4096);
  let url;
  try {
    url = new URL(raw);
  } catch {
    fail(name + ' must be a valid URL.');
  }
  if (url.protocol !== 'https:') fail(name + ' must use HTTPS.');
  return url.toString();
}

function formatExpiry(expiresAt) {
  const value = assertString(expiresAt, 'license.payload.expiresAt', 128);
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) fail('license.payload.expiresAt must be a valid ISO-8601 timestamp.');
  if (value.startsWith('9999-12-31T23:59:59.999Z')) return 'Perpetual';
  return new Date(timestamp).toISOString();
}

function assertLicense(license) {
  if (!license || typeof license !== 'object' || Array.isArray(license)) {
    fail('license is required.');
  }
  if (license.schema !== 'witness-license.v1') {
    fail('license must be a witness-license.v1 envelope.');
  }
  if (!license.payload || typeof license.payload !== 'object' || Array.isArray(license.payload)) {
    fail('license.payload is required.');
  }
  assertString(license.payload.licenseId, 'license.payload.licenseId', 256);
  assertString(license.payload.customerId, 'license.payload.customerId', 256);
  assertString(license.payload.plan, 'license.payload.plan', 128);
  assertString(license.payload.repoUrl, 'license.payload.repoUrl', 512);
  return license;
}

export function buildCustomerLicenseMessage({
  license,
  customerEmail,
  downloadUrl = null,
  onboardingUrl = 'https://witness-engine.com/get-started',
  supportEmail = WITNESS_SUPPORT_EMAIL,
  productName = 'WITNESS Engine'
} = {}) {
  assertLicense(license);
  const to = assertString(customerEmail, 'customerEmail', 320).toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(to)) fail('customerEmail must be a valid email address.');

  const support = assertString(supportEmail, 'supportEmail', 320).toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(support)) fail('supportEmail must be a valid email address.');

  const plan = formatPlan(license.payload.plan);
  const repoUrl = license.payload.repoUrl;
  const licenseId = license.payload.licenseId;
  const expiresAt = formatExpiry(license.payload.expiresAt);
  const safeDownloadUrl = downloadUrl === null || downloadUrl === undefined
    ? null
    : assertHttpsUrl(downloadUrl, 'downloadUrl');
  const safeOnboardingUrl = assertHttpsUrl(onboardingUrl, 'onboardingUrl');

  const subject = productName + ' — your ' + plan + ' license is ready';

  const text = [
    'Your WITNESS Engine license is ready.',
    '',
    'Plan: ' + plan,
    'Repository: ' + repoUrl,
    'License ID: ' + licenseId,
    'Valid until: ' + expiresAt,
    '',
    ...(safeDownloadUrl ? [
      'Download your license: ' + safeDownloadUrl,
      'The download link is a secure, time-limited link for your customer copy.',
      ''
    ] : []),
    'Your signed license is attached as witness-license.json.',
    'The attachment is the machine-readable license WITNESS uses for local verification.',
    'Getting started: ' + safeOnboardingUrl,
    '',
    'Next steps',
    '1. Download the attached witness-license.json file.',
    '2. Keep the file unchanged; its signature is part of the verification process.',
    '3. Follow the WITNESS getting-started guide to configure the trusted public key and run your first scan.',
    '',
    'Need help? Contact ' + support + '.',
    '',
    'WITNESS Engine'
  ].join('\n');

  const html = [
    '<!doctype html>',
    '<html lang="en"><body style="margin:0;background:#f5f6f8;color:#15171a;font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;">',
    '<div style="padding:32px 16px;">',
    '<div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e2e5e9;border-radius:18px;overflow:hidden;">',
    '<div style="padding:28px 30px;border-bottom:1px solid #eceef1;background:#15171a;color:#ffffff;">',
    '<div style="font-size:12px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;opacity:.8;">WITNESS ENGINE</div>',
    '<div style="font-size:30px;font-weight:800;letter-spacing:-.03em;margin-top:10px;">Your license is ready.</div>',
    '</div>',
    '<div style="padding:30px;">',
    '<p style="margin:0 0 22px;font-size:16px;line-height:1.6;color:#424951;">Your signed WITNESS license is ready to use.</p>',
    '<table role="presentation" width="100%" style="border-collapse:collapse;margin:0 0 24px;">',
    '<tr><td style="padding:8px 0;color:#737b84;font-size:12px;">Plan</td><td style="padding:8px 0;text-align:right;font-weight:750;">' + escapeHtml(plan) + '</td></tr>',
    '<tr><td style="padding:8px 0;color:#737b84;font-size:12px;">Repository</td><td style="padding:8px 0;text-align:right;font-weight:650;word-break:break-all;">' + escapeHtml(repoUrl) + '</td></tr>',
    '<tr><td style="padding:8px 0;color:#737b84;font-size:12px;">License ID</td><td style="padding:8px 0;text-align:right;font-weight:650;">' + escapeHtml(licenseId) + '</td></tr>',
    '<tr><td style="padding:8px 0;color:#737b84;font-size:12px;">Valid until</td><td style="padding:8px 0;text-align:right;font-weight:750;">' + escapeHtml(expiresAt) + '</td></tr>',
    '</table>',
    ...(safeDownloadUrl ? [
      '<div style="margin-bottom:12px;text-align:center;"><a href="' + escapeHtml(safeDownloadUrl) + '" style="display:inline-block;padding:13px 20px;background:#15171a;color:#ffffff;border-radius:10px;text-decoration:none;font-weight:800;">Download License</a></div>'
    ] : []),
    '<div style="margin-bottom:22px;text-align:center;"><a href="' + escapeHtml(safeOnboardingUrl) + '" style="display:inline-block;padding:11px 18px;background:#eef0f3;color:#20252b;border-radius:10px;text-decoration:none;font-weight:800;">Open Getting Started</a></div>',
    '<div style="padding:18px;border:1px solid #e3e6ea;border-radius:14px;background:#f7f8fa;">',
    '<div style="font-weight:800;margin-bottom:7px;">Your license is attached</div>',
    '<div style="font-size:13px;line-height:1.6;color:#5d646d;">Download <strong>witness-license.json</strong>. WITNESS uses this signed machine-readable file for local verification. Do not edit it after download.</div>',
    '</div>',
    '<div style="margin-top:24px;">',
    '<div style="font-size:13px;font-weight:800;margin-bottom:8px;">Next steps</div>',
    '<ol style="margin:0;padding-left:20px;color:#4d555f;font-size:13px;line-height:1.8;">',
    '<li>Download the attached license file.</li>',
    '<li>Keep the file unchanged so its signature remains valid.</li>',
    '<li>Use your WITNESS onboarding instructions to configure the trusted public key and start your first scan.</li>',
    '</ol>',
    '</div>',
    '<div style="margin-top:26px;padding-top:20px;border-top:1px solid #eceef1;font-size:13px;line-height:1.6;color:#656d76;">Need help? Email <a href="mailto:' + escapeHtml(support) + '" style="color:#15171a;font-weight:750;">' + escapeHtml(support) + '</a>.</div>',
    '</div>',
    '<div style="padding:18px 30px;background:#fafbfc;color:#8a9199;font-size:11px;">WITNESS Engine · Signed license delivery</div>',
    '</div>',
    '</div>',
    '</body></html>'
  ].join('');

  const licenseText = JSON.stringify(license, null, 2) + '\n';

  return Object.freeze({
    contract: LICENSE_CUSTOMER_MESSAGE_CONTRACT,
    to,
    subject,
    text,
    html,
    attachment: Object.freeze({
      filename: 'witness-license.json',
      contentType: 'application/json',
      content: licenseText
    })
  });
}
