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
  allowedNetworkOrigins=null,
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

  const navigationOrigins = new Set([targetOrigin]);
  for (const value of Array.isArray(allowedOrigins) ? allowedOrigins : []) {
    const origin = originOf(value);
    if (origin) navigationOrigins.add(origin);
  }
  const networkOrigins = new Set([targetOrigin]);
  const explicitNetworkOrigins = allowedNetworkOrigins == null ? allowedOrigins : allowedNetworkOrigins;
  for (const value of Array.isArray(explicitNetworkOrigins) ? explicitNetworkOrigins : []) {
    const origin = originOf(value);
    if (origin) networkOrigins.add(origin);
  }

  const handler = async route => {
    const request = route.request();
    const documentRequest = isDocumentRequest(request);
    if (documentRequest) {
      try {
        if (!request.frame?.()) throw new Error('Frame for this navigation request is not available.');
      } catch (error) {
        await onBlocked({
          url:request.url(),
          origin:originOf(request.url()),
          method:request.method(),
          frameUrl:null,
          fromUrl:request.url(),
          status:null,
          reason:'navigation-page-context-unresolved',
          resourceType:request.resourceType(),
          error:String(error?.message || error || 'unknown error').slice(0,800)
        });
        try { await route.abort('blockedbyclient'); } catch {}
        return;
      }
    }
    const requestOrigin = originOf(request.url());
    const allowedOriginsForRequest = documentRequest ? navigationOrigins : networkOrigins;

    if (!allowedOriginsForRequest.has(requestOrigin)) {
      await onBlocked({
        url: request.url(),
        origin: requestOrigin,
        method: request.method(),
        frameUrl: request.frame()?.url() || null,
        fromUrl: request.url(),
        status: null,
        reason: documentRequest ? 'navigation-origin-not-allowed' : 'network-origin-not-allowed',
        resourceType: request.resourceType()
      });
      try { await route.abort('blockedbyclient'); } catch {}
      return;
    }

    if (!documentRequest) {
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
    if (destination && !navigationOrigins.has(originOf(destination))) {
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

  const websocketOwner = context && typeof context.routeWebSocket === 'function' ? context : page;
  const websocketHandler = async ws => {
    const url = ws.url();
    const origin = originOf(url);
    if (!networkOrigins.has(origin)) {
      await onBlocked({
        url,
        origin,
        method: 'GET',
        frameUrl: null,
        fromUrl: url,
        status: null,
        reason: 'network-origin-not-allowed',
        resourceType: 'websocket'
      });
      try { await ws.close({code: 1008, reason: 'WITNESS network origin blocked'}); } catch {}
      return;
    }
    try { await ws.connectToServer(); } catch (error) {
      await onBlocked({
        url,
        origin,
        method: 'GET',
        frameUrl: null,
        fromUrl: url,
        status: null,
        reason: 'websocket-connect-failed',
        resourceType: 'websocket',
        error: String(error?.message || error || 'unknown error').slice(0, 400)
      });
      try { await ws.close({code: 1011, reason: 'WITNESS websocket connection failed'}); } catch {}
    }
  };
  if (websocketOwner && typeof websocketOwner.routeWebSocket === 'function') {
    await websocketOwner.routeWebSocket('**/*', websocketHandler);
  }

  return {
    origins: navigationOrigins,
    networkOrigins,
    dispose: async() => {
      try { await owner.unroute('**/*', handler); } catch {}
      if (websocketOwner && typeof websocketOwner.unrouteWebSocket === 'function') {
        try { await websocketOwner.unrouteWebSocket('**/*', websocketHandler); } catch {}
      }
    }
  };
}
