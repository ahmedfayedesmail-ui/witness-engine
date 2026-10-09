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

function responseHeader(headers, name) {
  const wanted = String(name).toLowerCase();
  if (Array.isArray(headers)) {
    return headers.find(header => String(header?.name || '').toLowerCase() === wanted)?.value || null;
  }
  if (headers && typeof headers === 'object') {
    const key = Object.keys(headers).find(value => value.toLowerCase() === wanted);
    return key ? headers[key] : null;
  }
  return null;
}

function isRedirectStatus(status) {
  return [301, 302, 303, 307, 308].includes(Number(status));
}

function websocketOriginEquivalent(origin) {
  try {
    const parsed = new URL(String(origin));
    if (parsed.protocol === 'ws:') return new URL('http:' + String(origin).slice(3)).origin;
    if (parsed.protocol === 'wss:') return new URL('https:' + String(origin).slice(4)).origin;
  } catch {}
  return origin;
}

function networkOriginAllowed(origin, networkOrigins, resourceType=null) {
  if (networkOrigins.has(origin)) return true;
  if (String(resourceType || '').toLowerCase() === 'websocket') {
    return networkOrigins.has(websocketOriginEquivalent(origin));
  }
  return false;
}

function allowedOriginsForResourceType(resourceType, navigationOrigins, networkOrigins) {
  return String(resourceType || '').toLowerCase() === 'document' ? navigationOrigins : networkOrigins;
}

async function continuePausedResponse(session, requestId) {
  try {
    await session.send('Fetch.continueResponse', {requestId});
    return;
  } catch {}

  try {
    await session.send('Fetch.continueRequest', {requestId});
    return;
  } catch {}

  try {
    await session.send('Fetch.failRequest', {requestId, errorReason: 'Aborted'});
  } catch {}
}

export async function installNavigationBoundary({
  page=null,
  context=null,
  targetUrl,
  allowedOrigins=[],
  allowedNetworkOrigins=null,
  onBlocked=async()=>{}
} = {}) {
  const browserContext = context || page?.context?.() || null;
  const owner = browserContext || page;

  if (!owner || typeof owner.route !== 'function') {
    throw new Error('NAVIGATION_BOUNDARY_OWNER_INVALID: route() is required.');
  }

  const targetOrigin = originOf(targetUrl);
  if (!targetOrigin) {
    throw new Error('NAVIGATION_BOUNDARY_TARGET_INVALID: target URL must have a valid HTTP(S) origin.');
  }

  // Network blocking must not depend on the diagnostic callback succeeding.
  // Retain only bounded, non-sensitive metadata so the scanner can surface the
  // loss of a blocked-event diagnostic without allowing the request to proceed.
  const callbackFailures = [];
  const notifyBlocked = async block => {
    try {
      await onBlocked(block);
    } catch (error) {
      callbackFailures.push({
        origin: originOf(block?.url) || block?.origin || null,
        reason: String(block?.reason || 'blocked').slice(0, 120),
        resourceType: String(block?.resourceType || 'unknown').slice(0, 80),
        error: String(error?.message || error || 'unknown error').slice(0, 400)
      });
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

  // Request-stage boundary. browserContext.route covers the initial request of
  // popups as well as ordinary pages, and therefore blocks disallowed origins
  // before the destination receives the request.
  const handler = async route => {
    const request = route.request();
    const documentRequest = isDocumentRequest(request);

    if (documentRequest) {
      try {
        if (!request.frame?.()) {
          throw new Error('Frame for this navigation request is not available.');
        }
      } catch (error) {
        // Abort before recording; the evidence callback is fallible and must not
        // control whether an out-of-scope document reaches its destination.
        await route.abort('blockedbyclient');
        await notifyBlocked({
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
        return;
      }
    }

    const requestOrigin = originOf(request.url());
    const allowed = documentRequest ? navigationOrigins : networkOrigins;
    const requestAllowed = documentRequest
      ? allowed.has(requestOrigin)
      : networkOriginAllowed(requestOrigin, allowed, request.resourceType());
    if (!requestAllowed) {
      // Enforce the boundary before attempting to persist the blocked event.
      await route.abort('blockedbyclient');
      await notifyBlocked({
        url: request.url(),
        origin: requestOrigin,
        method: request.method(),
        frameUrl: request.frame()?.url() || null,
        fromUrl: request.url(),
        status: null,
        reason: documentRequest ? 'navigation-origin-not-allowed' : 'network-origin-not-allowed',
        resourceType: request.resourceType()
      });
      return;
    }

    try { await route.continue(); } catch {}
  };

  await owner.route('**/*', handler);

  const sessionOwner = browserContext;
  if (!sessionOwner || typeof sessionOwner.newCDPSession !== 'function' || !page) {
    try { await owner.unroute('**/*', handler); } catch {}
    throw new Error('NAVIGATION_BOUNDARY_CDP_UNAVAILABLE: Chromium CDP redirect interception is required.');
  }

  let session;
  try {
    session = await sessionOwner.newCDPSession(page);
    await session.send('Fetch.enable', {
      patterns: [{urlPattern: '*', requestStage: 'Response'}]
    });
  } catch {
    try { await session?.detach(); } catch {}
    try { await owner.unroute('**/*', handler); } catch {}
    throw new Error('NAVIGATION_BOUNDARY_CDP_UNAVAILABLE: failed to enable Chromium redirect interception.');
  }

  const pausedHandler = async params => {
    try {
      const status = Number(params.responseStatusCode || 0);
      const requestUrl = String(params.request?.url || '');
      const location = responseHeader(params.responseHeaders, 'location');

      if (isRedirectStatus(status) && location) {
        let destination = null;
        try { destination = new URL(location, requestUrl).toString(); } catch {}

        const resourceOrigins = allowedOriginsForResourceType(
          params.resourceType,
          navigationOrigins,
          networkOrigins
        );
        const destinationOrigin = originOf(destination);
        const documentRequest = String(params.resourceType || '').toLowerCase() === 'document';

        const destinationAllowed = String(params.resourceType || '').toLowerCase() === 'websocket'
          ? networkOriginAllowed(destinationOrigin, networkOrigins, 'websocket')
          : resourceOrigins.has(destinationOrigin);
        if (!destination || !destinationAllowed) {
          const blockedEvidence = {
            url: destination || requestUrl,
            origin: destinationOrigin,
            method: String(params.request?.method || 'GET'),
            frameUrl: page.url?.() || null,
            fromUrl: requestUrl,
            status,
            reason: documentRequest
              ? 'navigation-redirect-origin-not-allowed'
              : 'network-redirect-origin-not-allowed',
            resourceType: String(params.resourceType || '').toLowerCase() || null
          };
          // Fail the redirected request before attempting fallible evidence work.
          await session.send('Fetch.failRequest', {
            requestId: params.requestId,
            errorReason: 'BlockedByClient'
          });
          await notifyBlocked(blockedEvidence);
          return;
        }
      }

      await continuePausedResponse(session, params.requestId);
    } catch {
      // Fail closed on inspection or evidence-recording errors. Never resume a
      // paused response here: it may be a cross-origin redirect under review.
      try {
        await session.send('Fetch.failRequest', {
          requestId: params.requestId,
          errorReason: 'BlockedByClient'
        });
      } catch {}
    }
  };

  session.on('Fetch.requestPaused', pausedHandler);

  const websocketOwner = browserContext && typeof browserContext.routeWebSocket === 'function'
    ? browserContext
    : page;
  const websocketHandler = async ws => {
    const url = ws.url();
    const origin = originOf(url);

    if (!networkOriginAllowed(origin, networkOrigins, 'websocket')) {
      // Close the forbidden channel before attempting diagnostic work.
      try { await ws.close({code: 1008, reason: 'WITNESS network origin blocked'}); } catch {}
      await notifyBlocked({
        url,
        origin,
        method: 'GET',
        frameUrl: null,
        fromUrl: url,
        status: null,
        reason: 'network-origin-not-allowed',
        resourceType: 'websocket'
      });
      return;
    }

    try {
      await ws.connectToServer();
    } catch (error) {
      await notifyBlocked({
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
    callbackFailures,
    dispose: async() => {
      try { await owner.unroute('**/*', handler); } catch {}
      try { await session.send('Fetch.disable'); } catch {}
      try { await session.detach(); } catch {}
      if (websocketOwner && typeof websocketOwner.unrouteWebSocket === 'function') {
        try { await websocketOwner.unrouteWebSocket('**/*', websocketHandler); } catch {}
      }
    }
  };
}
