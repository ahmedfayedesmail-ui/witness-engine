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

function redirectDestinationFromPaused(params) {
  const status = Number(params?.responseStatusCode || 0);
  if (status < 300 || status >= 400) return null;
  const locationHeader = (params?.responseHeaders || []).find(
    header => String(header?.name || '').toLowerCase() === 'location'
  );
  const location = locationHeader?.value || '';
  if (!location) return null;
  try { return new URL(location, params?.request?.url || '').toString(); } catch { return null; }
}

function isDocumentResourceType(resourceType) {
  return String(resourceType || '').toLowerCase() === 'document';
}

async function installCdpRedirectBoundary({page, navigationOrigins, networkOrigins, onBlocked}) {
  if (!page || typeof page.context !== 'function' || typeof page.context().newCDPSession !== 'function') {
    throw new Error('NAVIGATION_BOUNDARY_CDP_UNAVAILABLE: Chromium CDP response interception is required.');
  }

  const session = await page.context().newCDPSession(page);
  const networkResourceTypes = new Map();
  let disposed = false;
  const handler = async params => {
    if (disposed) return;
    const request = params?.request || {};
    const requestUrl = String(request.url || '');
    const resourceType = String(request.resourceType || networkResourceTypes.get(params?.networkId) || '');
    const origins = isDocumentResourceType(resourceType) ? navigationOrigins : networkOrigins;
    const destination = redirectDestinationFromPaused(params);

    try {
      if (destination && !origins.has(originOf(destination))) {
        await onBlocked({
          url: destination,
          origin: originOf(destination),
          method: request.method || 'GET',
          frameUrl: null,
          fromUrl: requestUrl,
          status: Number(params?.responseStatusCode || 0),
          reason: isDocumentResourceType(resourceType)
            ? 'navigation-redirect-origin-not-allowed'
            : 'network-redirect-origin-not-allowed',
          resourceType: resourceType || null
        });
        await session.send('Fetch.failRequest', {
          requestId: params.requestId,
          errorReason: 'BlockedByClient'
        });
        return;
      }

      await session.send('Fetch.continueResponse', {
        requestId: params.requestId
      });
    } catch (error) {
      try {
        await onBlocked({
          url: requestUrl,
          origin: originOf(requestUrl),
          method: request.method || 'GET',
          frameUrl: null,
          fromUrl: requestUrl,
          status: Number(params?.responseStatusCode || 0) || null,
          reason: 'network-interception-failed',
          resourceType: resourceType || null,
          error: String(error?.message || error || 'unknown error').slice(0, 400)
        });
      } catch {}
      try {
        await session.send('Fetch.failRequest', {
          requestId: params.requestId,
          errorReason: 'BlockedByClient'
        });
      } catch {}
    }
  };

  const networkHandler = params => {
    if (params?.requestId && params?.type) networkResourceTypes.set(params.requestId, String(params.type));
  };
  session.on('Network.requestWillBeSent', networkHandler);
  try {
    await session.send('Network.enable');
    session.on('Fetch.requestPaused', handler);
    await session.send('Fetch.enable', {
      patterns: [
        {urlPattern: 'http://*/*', requestStage: 'Response'},
        {urlPattern: 'https://*/*', requestStage: 'Response'}
      ]
    });
  } catch (error) {
    try { session.off('Fetch.requestPaused', handler); } catch {}
    try { session.off('Network.requestWillBeSent', networkHandler); } catch {}
    try { await session.detach(); } catch {}
    throw new Error(
      'NAVIGATION_BOUNDARY_CDP_ENABLE_FAILED: ' +
      String(error?.message || error || 'unknown error').slice(0, 800)
    );
  }

  return {
    dispose: async() => {
      if (disposed) return;
      disposed = true;
      try { session.off('Fetch.requestPaused', handler); } catch {}
      try { session.off('Network.requestWillBeSent', networkHandler); } catch {}
      try { networkResourceTypes.clear(); } catch {}
      try { await session.send('Fetch.disable'); } catch {}
      try { await session.send('Network.disable'); } catch {}
      try { await session.detach(); } catch {}
    }
  };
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

  const cdpRedirectGuards = new Map();
  const attachCdpGuard = async attachedPage => {
    if (!attachedPage || cdpRedirectGuards.has(attachedPage)) return true;
    try {
      const guard = await installCdpRedirectBoundary({
        page: attachedPage,
        navigationOrigins,
        networkOrigins,
        onBlocked
      });
      cdpRedirectGuards.set(attachedPage, guard);
      return true;
    } catch (error) {
      try {
        await onBlocked({
          url: attachedPage.url?.() || null,
          origin: originOf(attachedPage.url?.() || ''),
          method: 'GET',
          frameUrl: null,
          fromUrl: attachedPage.url?.() || null,
          status: null,
          reason: 'navigation-cdp-attach-failed',
          resourceType: 'document',
          error: String(error?.message || error || 'unknown error').slice(0, 800)
        });
      } catch {}
      return false;
    }
  };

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
    try {
      const requestPage = request.frame?.()?.page?.() || null;
      if (requestPage) {
        const cdpReady = await attachCdpGuard(requestPage);
        if (!cdpReady) {
          try { await route.abort('blockedbyclient'); } catch {}
          return;
        }
      }
    } catch (error) {
      try {
        await onBlocked({
          url: request.url(),
          origin: originOf(request.url()),
          method: request.method(),
          frameUrl: null,
          fromUrl: request.url(),
          status: null,
          reason: 'navigation-page-context-unresolved',
          resourceType: request.resourceType(),
          error: String(error?.message || error || 'unknown error').slice(0, 800)
        });
      } catch {}
      try { await route.abort('blockedbyclient'); } catch {}
      return;
    }
    const requestOrigin = originOf(request.url());
    const documentRequest = isDocumentRequest(request);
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

    try { await route.continue(); } catch {}
  };

  await owner.route('**/*', handler);

  const websocketOwner = context && typeof context.routeWebSocket === 'function'
    ? context
    : page;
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
    try {
      await ws.connectToServer();
    } catch (error) {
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

  await attachCdpGuard(page);
  let popupHandler = null;
  if (context && typeof context.on === 'function') {
    popupHandler = popup => { void attachCdpGuard(popup); };
    context.on('page', popupHandler);
  }

  return {
    origins: navigationOrigins,
    networkOrigins,
    dispose: async() => {
      try { await owner.unroute('**/*', handler); } catch {}
      try {
        if (websocketOwner && typeof websocketOwner.unrouteWebSocket === 'function') {
          await websocketOwner.unrouteWebSocket('**/*', websocketHandler);
        }
      } catch {}
      try {
        if (context && popupHandler && typeof context.off === 'function') {
          context.off('page', popupHandler);
        }
      } catch {}
      for (const guard of cdpRedirectGuards.values()) {
        try { await guard.dispose(); } catch {}
      }
      cdpRedirectGuards.clear();
    }
  };
}
