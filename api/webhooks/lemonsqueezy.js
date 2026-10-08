import { LicenseAuthorityError } from '../../src/license-authority.js';
import { createLiveBillingRuntime } from '../../services/billing/live-runtime.js';
import { verifyLemonSqueezySignature } from '../../services/billing/lemon-squeezy-adapter.js';

export const config = {
  api: {
    bodyParser: false
  }
};

export const LEMON_SQUEEZY_MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;

export async function readRawBody(req, {maxBytes = LEMON_SQUEEZY_MAX_WEBHOOK_BODY_BYTES} = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1024 || maxBytes > 4 * 1024 * 1024) {
    throw new LicenseAuthorityError(
      'LEMON_WEBHOOK_BODY_LIMIT_INVALID',
      'Lemon Squeezy webhook body safety limit must be between 1 KiB and 4 MiB.'
    );
  }

  const contentLength = header(req, 'content-length');
  if (contentLength !== undefined && contentLength !== null && String(contentLength).trim() !== '') {
    const parsedLength = Number(contentLength);
    if (Number.isSafeInteger(parsedLength) && parsedLength > maxBytes) {
      throw new LicenseAuthorityError(
        'LEMON_WEBHOOK_BODY_TOO_LARGE',
        'Lemon Squeezy webhook request body exceeds the safety limit.'
      );
    }
  }

  const chunks = [];
  let total = 0;
  try {
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buffer.length;
      if (total > maxBytes) {
        throw new LicenseAuthorityError(
          'LEMON_WEBHOOK_BODY_TOO_LARGE',
          'Lemon Squeezy webhook request body exceeds the safety limit.'
        );
      }
      chunks.push(buffer);
    }
  } catch (error) {
    if (error instanceof LicenseAuthorityError) throw error;
    throw new LicenseAuthorityError(
      'LEMON_WEBHOOK_BODY_READ_FAILED',
      'Lemon Squeezy webhook request body could not be read safely.'
    );
  }
  return Buffer.concat(chunks, total);
}

function header(req, name) {
  const value = req.headers?.[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

function clientError(error) {
  return error instanceof LicenseAuthorityError && (
    /^LEMON_/.test(error.code || '') ||
    /^BILLING_IDEMPOTENCY_/.test(error.code || '') ||
    error.code === 'LICENSE_NOT_FOUND'
  );
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ok:false, error:'METHOD_NOT_ALLOWED'});
    return;
  }

  let runtime;
  try {
    const rawBody = await readRawBody(req);
    const signature = header(req, 'x-signature');
    const eventName = header(req, 'x-event-name');
    const signingSecret = process.env.WITNESS_LEMONSQUEEZY_WEBHOOK_SECRET;
    if (!signingSecret || !verifyLemonSqueezySignature({
      rawBody,
      signature,
      signingSecrets: [signingSecret]
    })) {
      res.status(400).json({ok:false, error:'LEMON_SIGNATURE_INVALID'});
      return;
    }

    runtime = await createLiveBillingRuntime();
    const result = await runtime.providers.lemonSqueezy.handleWebhook({
      rawBody,
      signature,
      eventName
    });

    res.status(200).json({
      ok: true,
      provider: 'lemon-squeezy',
      status: result.status,
      observedOnly: Boolean(result.observedOnly),
      authorityState: result.authorityState || null,
      authorityEvent: result.authorityEvent || null
    });
  } catch (error) {
    if (error?.code === 'LEMON_WEBHOOK_BODY_TOO_LARGE') {
      res.status(413).json({ok:false, error:'LEMON_WEBHOOK_BODY_TOO_LARGE'});
      return;
    }
    if (clientError(error)) {
      res.status(400).json({ok:false, error:error.code || 'WEBHOOK_REJECTED'});
      return;
    }
    console.error('WITNESS Lemon Squeezy webhook processing failed:', error?.message || error);
    res.status(500).json({ok:false, error:'WEBHOOK_PROCESSING_FAILED'});
  } finally {
    try {
      await runtime?.pool?.end?.();
    } catch (error) {
      console.error('WITNESS Lemon Squeezy webhook pool shutdown failed:', error?.message || error);
    }
  }
}
