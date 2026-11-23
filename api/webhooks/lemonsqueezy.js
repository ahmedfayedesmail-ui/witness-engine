import { LicenseAuthorityError } from '../../src/license-authority.js';
import { createLiveBillingRuntime } from '../../services/billing/live-runtime.js';

export const config = {
  api: {
    bodyParser: false
  }
};

// Lemon Squeezy event bodies are small JSON objects; a larger body is refused before any runtime starts.
export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;

// Lemon Squeezy retries every delivery that is not answered 200. These codes name a refusal that a later retry can
// pass (409) or a provider that failed upstream (502). Other refusals of the event are 400; anything else is 500.
const RETRY_LATER_CODES = new Set([
  'LEMON_ACTIVATION_UNRESOLVED',
  'FULFILLMENT_DELIVERY_IN_FLIGHT',
  'FULFILLMENT_CANCELLATION_DURING_DELIVERY',
  'FULFILLMENT_REFUND_BEFORE_PAYMENT'
]);

const UPSTREAM_CODES = new Set([
  'LEMON_SUBSCRIPTION_LOOKUP_FAILED',
  'LEMON_SUBSCRIPTION_RESPONSE_INVALID',
  'RESEND_DELIVERY_NETWORK_ERROR',
  'RESEND_DELIVERY_REJECTED',
  'RESEND_DELIVERY_RESPONSE_INVALID'
]);

async function readRawBody(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    // Read to the end so the response can still be written; keep nothing past the limit.
    if (size <= maxBytes) chunks.push(buffer);
  }
  return size > maxBytes ? null : Buffer.concat(chunks);
}

function header(req, name) {
  const value = req.headers?.[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

function refusalStatus(error) {
  if (!(error instanceof LicenseAuthorityError)) return null;
  const code = error.code || '';
  if (RETRY_LATER_CODES.has(code)) return 409;
  if (UPSTREAM_CODES.has(code)) return 502;
  if (/^LEMON_/.test(code) || /^BILLING_IDEMPOTENCY_/.test(code) || code === 'LICENSE_NOT_FOUND' ||
      code === 'FULFILLMENT_RENEWAL_AFTER_REFUND' ||
      /^FULFILLMENT_[A-Z_]*_(MISMATCH|CONFLICT|CANCELLED)$/.test(code)) {
    return 400;
  }
  return null;
}

export function createLemonSqueezyWebhookHandler({
  createRuntime = createLiveBillingRuntime,
  log = console,
  maxBodyBytes = MAX_WEBHOOK_BODY_BYTES
} = {}) {
  return async function handler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      res.status(405).json({ok:false, error:'METHOD_NOT_ALLOWED'});
      return;
    }

    let runtime;
    try {
      const rawBody = await readRawBody(req, maxBodyBytes);
      if (rawBody === null) {
        res.status(413).json({ok:false, error:'WEBHOOK_BODY_TOO_LARGE'});
        return;
      }
      const signature = header(req, 'x-signature');
      const eventName = header(req, 'x-event-name');

      runtime = await createRuntime();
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
      const status = refusalStatus(error);
      if (status) {
        // Only the code is answered and logged: it names the refusal, not data from the event or the runtime.
        log.warn('WITNESS Lemon Squeezy webhook refused (' + status + '):', error.code);
        res.status(status).json({ok:false, error:error.code});
        return;
      }
      log.error('WITNESS Lemon Squeezy webhook processing failed:', error?.code || 'UNEXPECTED_ERROR', error?.message || error);
      res.status(500).json({ok:false, error:'WEBHOOK_PROCESSING_FAILED'});
    } finally {
      try {
        await runtime?.pool?.end?.();
      } catch (error) {
        log.error('WITNESS Lemon Squeezy webhook pool shutdown failed:', error?.message || error);
      }
    }
  };
}

export default createLemonSqueezyWebhookHandler();
