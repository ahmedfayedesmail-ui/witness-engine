import { LicenseAuthorityError } from '@/lib/witness/license-authority.js';

export const RESEND_LICENSE_DELIVERY_CONTRACT = 'witness-resend-license-delivery.v1';
const DEFAULT_BASE_URL = 'https://api.resend.com';
const DEFAULT_TIMEOUT_MS = 8000;

function fail(code, message, details = {}) {
  throw new LicenseAuthorityError(code, message, details);
}

function assertString(value, name, max = 512) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    fail('RESEND_INPUT_INVALID', name + ' must be a non-empty bounded string.');
  }
  return value.trim();
}

function assertEmail(value, name) {
  const email = assertString(value, name, 320).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    fail('RESEND_EMAIL_INVALID', name + ' must be a valid email address.');
  }
  return email;
}

// Header-bound fields (sender display name, subject) must not carry CR, LF or other control
// characters, so a misconfigured or injected value cannot add headers or recipients.
function assertNoControlCharacters(value, name) {
  if (/[\u0000-\u001f\u007f]/.test(String(value))) {
    fail('RESEND_INPUT_INVALID', name + ' must not contain control characters.');
  }
  return value;
}

function assertContent(value, name, max = 10 * 1024 * 1024) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    fail('RESEND_INPUT_INVALID', name + ' must be a non-empty bounded string.');
  }
  return value;
}

function assertAttachments(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 10) {
    fail('RESEND_ATTACHMENTS_INVALID', 'Email attachments must be an array with at most 10 items.');
  }

  return value.map((attachment, index) => {
    if (!attachment || typeof attachment !== 'object' || Array.isArray(attachment)) {
      fail('RESEND_ATTACHMENT_INVALID', 'Attachment ' + index + ' must be an object.');
    }
    const filename = assertString(attachment.filename, 'attachments[' + index + '].filename', 255);
    const contentType = assertString(
      attachment.contentType || 'application/octet-stream',
      'attachments[' + index + '].contentType',
      128
    );
    const content = assertContent(
      attachment.content,
      'attachments[' + index + '].content'
    );
    return Object.freeze({filename, contentType, content});
  });
}

function toBase64(value) {
  return Buffer.from(value, 'utf8').toString('base64');
}

export function createResendLicenseDeliveryProvider({
  apiKey,
  from,
  baseUrl = DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  const secret = assertString(apiKey, 'RESEND_API_KEY', 4096);
  const fromAddress = assertEmail(String(from ?? '').split('<').pop()?.replace('>', '') || from, 'from');
  assertNoControlCharacters(from, 'from');

  if (typeof fetchImpl !== 'function') {
    fail('RESEND_FETCH_UNAVAILABLE', 'A fetch implementation is required for Resend delivery.');
  }

  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 30000) {
    fail('RESEND_TIMEOUT_INVALID', 'Resend delivery timeout must be between 1000 and 30000 milliseconds.');
  }

  let parsedBase;
  try {
    parsedBase = new URL(assertString(baseUrl, 'baseUrl', 2048));
  } catch {
    fail('RESEND_BASE_URL_INVALID', 'Resend baseUrl must be a valid URL.');
  }

  if (parsedBase.protocol !== 'https:') {
    fail('RESEND_BASE_URL_INSECURE', 'Resend delivery must use HTTPS.');
  }

  const endpoint = parsedBase.toString().replace(/\/$/, '') + '/emails';

  return Object.freeze({
    contract: RESEND_LICENSE_DELIVERY_CONTRACT,

    async send(message = {}) {
      const deliveryId = assertString(message.deliveryId, 'deliveryId', 256);
      const to = assertEmail(message.to, 'to');
      const subject = assertNoControlCharacters(assertString(message.subject, 'subject', 256), 'subject');
      const text = assertString(message.text, 'text', 20000);
      const attachments = assertAttachments(message.attachments);

      if (deliveryId.length > 256) {
        fail('RESEND_IDEMPOTENCY_KEY_INVALID', 'deliveryId must be at most 256 characters.');
      }

      const payload = {
        from,
        to: [to],
        subject,
        text,
        ...(attachments.length
          ? {
              attachments: attachments.map((attachment) => ({
                filename: attachment.filename,
                content: toBase64(attachment.content),
                content_type: attachment.contentType
              }))
            }
          : {})
      };

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        let response;
        try {
          response = await fetchImpl(endpoint, {
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + secret,
              'Content-Type': 'application/json',
              'Idempotency-Key': deliveryId
            },
            body: JSON.stringify(payload),
            signal: controller.signal
          });
        } catch (error) {
          fail('RESEND_DELIVERY_NETWORK_ERROR', 'Resend email delivery request failed.', {
            reason: error?.name === 'AbortError' ? 'timeout' : 'network'
          });
        }

        let body = null;
        try {
          body = await response.json();
        } catch {
          body = null;
        }

        if (!response.ok) {
          fail('RESEND_DELIVERY_REJECTED', 'Resend rejected the email delivery request.', {
            status: response.status,
            providerCode: typeof body?.error?.name === 'string' ? body.error.name : null
          });
        }

        const messageId =
          body?.id ||
          body?.data?.id ||
          null;

        if (typeof messageId !== 'string' || !messageId.trim()) {
          fail('RESEND_DELIVERY_RESPONSE_INVALID', 'Resend accepted the request but returned no email id.');
        }

        return Object.freeze({
          status: 'sent',
          messageId: messageId.trim()
        });
      } finally {
        clearTimeout(timer);
      }
    }
  });
}

// The webhook's email settings (docs/live-billing-activation.md), for the owner console: null when they are not set.
export function createResendLicenseDeliveryProviderFromEnv({env = process.env, ...options} = {}) {
  const provider = typeof env.WITNESS_EMAIL_PROVIDER === 'string' ? env.WITNESS_EMAIL_PROVIDER.trim().toLowerCase() : '';
  if (!provider) return null;
  if (provider !== 'resend') {
    fail('RESEND_PROVIDER_UNSUPPORTED', 'WITNESS_EMAIL_PROVIDER supports only resend.', {received: provider});
  }
  const apiKey = env.WITNESS_RESEND_API_KEY;
  const from = env.WITNESS_LICENSE_EMAIL_FROM;
  if (typeof apiKey !== 'string' || !apiKey.trim() || typeof from !== 'string' || !from.trim()) return null;
  return createResendLicenseDeliveryProvider({apiKey: apiKey.trim(), from: from.trim(), ...options});
}
