export function originOf(url) {
  try { return new URL(String(url)).origin; } catch { return null; }
}

export function navigationOriginAllowed(url, {targetUrl, allowedOrigins=[]} = {}) {
  const origin = originOf(url);
  if (!origin) return false;
  if (originOf(targetUrl) === origin) return true;

  return (Array.isArray(allowedOrigins) ? allowedOrigins : []).some(value => originOf(value) === origin);
}

export async function installNavigationBoundary(page, {
  targetUrl,
  allowedOrigins=[],
  onBlocked=async()=>{}
} = {}) {
  if (!page || typeof page.route !== 'function') {
    throw new Error('NAVIGATION_BOUNDARY_PAGE_INVALID: page.route is required.');
  }
  if (!originOf(targetUrl)) {
    throw new Error('NAVIGATION_BOUNDARY_TARGET_INVALID: target URL must have a valid HTTP(S) origin.');
  }

  const origins = new Set([originOf(targetUrl)]);
  for (const value of Array.isArray(allowedOrigins) ? allowedOrigins : []) {
    const origin = originOf(value);
    if (origin) origins.add(origin);
  }

  await page.route('**/*', async route => {
    const request = route.request();
    if (request.isNavigationRequest() || request.resourceType() === 'document') {
      const origin = originOf(request.url());
      if (!origin || !origins.has(origin)) {
        await onBlocked({
          url: request.url(),
          origin,
          method: request.method(),
          frameUrl: request.frame()?.url() || null
        });
        try { await route.abort('blockedbyclient'); } catch {}
        return;
      }
    }

    try { await route.continue(); } catch {}
  });

  return {origins};
}
