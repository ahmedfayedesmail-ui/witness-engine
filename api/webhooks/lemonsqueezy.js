import { LicenseAuthorityError } from '../../src/license-authority.js';
import { createLiveBillingRuntime } from '../../services/billing/live-runtime.js';
import { verifyLemonSqueezySignature } from '../../services/billing/lemon-squeezy-adapter.js';

export const config = {
  api: {
    bodyParser: false
  }
};

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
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
