const OFFICIAL_LEMON_SQUEEZY_API_ORIGIN = 'https://api.lemonsqueezy.com';

function assertExactOfficialOrigin(parsed, name) {
  if (
    parsed.protocol !== 'https:' ||
    parsed.origin !== OFFICIAL_LEMON_SQUEEZY_API_ORIGIN ||
    parsed.username ||
    parsed.password ||
    parsed.port ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error(name + ' must be an exact HTTPS Lemon Squeezy API URL.');
  }
  return parsed;
}

export function parseLemonSqueezyApiBaseUrl(value, {name='baseUrl', pathPrefix=''} = {}) {
  let parsed;
  try {
    parsed = new URL(String(value || '').trim());
  } catch {
    throw new Error(name + ' must be a valid HTTPS Lemon Squeezy API URL.');
  }
  assertExactOfficialOrigin(parsed, name);

  const normalizedPath = parsed.pathname.replace(/\/+$/, '') || '/';
  const expectedPath = pathPrefix ? ('/' + String(pathPrefix).replace(/^\/+|\/+$/g, '')) : '/';
  if (normalizedPath !== expectedPath) {
    throw new Error(name + ' must use the canonical Lemon Squeezy API path ' + expectedPath + '.');
  }
  parsed.pathname = normalizedPath;
  return parsed;
}

export const LEMON_SQUEEZY_API_ORIGIN = OFFICIAL_LEMON_SQUEEZY_API_ORIGIN;
