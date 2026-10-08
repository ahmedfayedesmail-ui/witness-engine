export function originOf(url) {
  try { return new URL(String(url)).origin; } catch { return null; }
}

export function navigationOriginAllowed(url, {targetUrl, allowedOrigins=[]} = {}) {
  const origin = originOf(url);
  if (!origin) return false;
  if (originOf(targetUrl) === origin) return true;
  return (Array.isArray(allowedOrigins) ? allowedOrigins : []).some(value => originOf(value) === origin);
}

function isDocumentRequest(request) {
  return request.isNavigationRequest() || request.resourceType() === 'document';
}

function redirectDestination(requestUrl, response) {
  if (response.status() < 300 || response.status() >= 400) return null;
  const location = response.headers()?.location || response.headers()?.Location || '';
  if (!location) return null;
  try { return new URL(location, requestUrl).toString(); } catch { return null; }
}

export async function installNavigationBoundary({
  page=null,
  context=null,
  targetUrl,
  allowedOrigins=[],
  onBlocked=async()=>{}
} = {}) {
  const owner = context || page;
  if (!owner || typeof owner.route !== 'function') {
    throw new Error('NAVIGATION_BOUNDARY_OWNER_INVALID: route() is required.');
  }

  const targetOrigin = originOf(targetUrl);
  if (!targetOrigin) {
    throw new Error('NAVIGATION_BOUNDARY_TARGET_INVALID: target URL must have a valid HTTP(S) origin.');
  }

  const origins = new Set([targetOrigin]);
  for (const value of Array.isArray(allowedOrigins) ? allowedOrigins : []) {
    const origin = originOf(value);
    if (origin) origins.add(origin);
  }

  const handler = async route => {
    const request = route.request();
    const requestOrigin = originOf(request.url());

    if (isDocumentRequest(request) && !origins.has(requestOrigin)) {
      await onBlocked({
        url: request.url(),
        origin: requestOrigin,
        method: request.method(),
        frameUrl: request.frame()?.url() || null,
        fromUrl: request.url(),
        status: null,
        reason: 'navigation-origin-not-allowed'
      });
      try { await route.abort('blockedbyclient'); } catch {}
      return;
    }

    if (!isDocumentRequest(request)) {
      try { await route.continue(); } catch {}
      return;
    }

    let response;
    try {
      response = await route.fetch({maxRedirects:0});
    } catch (error) {
      await onBlocked({
        url:request.url(),
        origin:originOf(request.url()),
        method:request.method(),
        frameUrl:request.frame()?.url() || null,
        fromUrl:request.url(),
        status:null,
        reason:'navigation-inspection-failed'
      });
      try { await route.abort('blockedbyclient'); } catch {}
      return;
    }

    const destination = redirectDestination(request.url(), response);
    if (destination && !origins.has(originOf(destination))) {
      await onBlocked({
        url: destination,
        origin: originOf(destination),
        method: request.method(),
        frameUrl: request.frame()?.url() || null,
        fromUrl: request.url(),
        status: response.status()
      });
      try { await response.dispose(); } catch {}
      try { await route.abort('blockedbyclient'); } catch {}
      return;
    }

    if (!destination) {
      try { await response.dispose(); } catch {}
      try { await route.continue(); } catch {}
      return;
    }

    try {
      await route.fulfill({response});
    } catch {
      await onBlocked({
        url:request.url(),
        origin:originOf(request.url()),
        method:request.method(),
        frameUrl:request.frame()?.url() || null,
        fromUrl:request.url(),
        status:response.status(),
        reason:'navigation-fulfillment-failed'
      });
      try { await route.abort('blockedbyclient'); } catch {}
    }
  };

  await owner.route('**/*', handler);

  return {
    origins,
    dispose: async() => {
      try { await owner.unroute('**/*', handler); } catch {}
    }
  };
}
