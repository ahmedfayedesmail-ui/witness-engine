const OFFICIAL_RESEND_API_ORIGIN = 'https://api.resend.com';

export function parseResendApiBaseUrl(value, {name='baseUrl'} = {}) {
  let parsed;
  try {
    parsed = new URL(String(value || '').trim());
  } catch {
    throw new Error(name + ' must be a valid HTTPS Resend API URL.');
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.origin !== OFFICIAL_RESEND_API_ORIGIN ||
    parsed.username ||
    parsed.password ||
    parsed.port ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error(name + ' must be an exact HTTPS Resend API URL.');
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '') || '/';
  if (normalizedPath !== '/') {
    throw new Error(name + ' must use the canonical Resend API root path /.');
  }
  parsed.pathname = '/';
  return parsed;
}

export const RESEND_API_ORIGIN = OFFICIAL_RESEND_API_ORIGIN;
