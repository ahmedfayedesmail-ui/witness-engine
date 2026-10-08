export function originOf(url) {
  try { return new URL(String(url)).origin; } catch { return null; }
}

export function navigationOriginAllowed(url, {targetUrl, allowedOrigins=[]} = {}) {
  const origin = originOf(url);
  if (!origin) return false;
  if (originOf(targetUrl) === origin) return true;
  return (Array.isArray(allowedOrigins) ? allowedOrigins : []).some(value => originOf(value) === origin);
}

export async function installNavigationBoundary({
  page=null,
  context=null,
  targetUrl,
  allowedOrigins=[],
  onBlocked=async()=>{}
} = {}) {
  const origins = new Set([originOf(targetUrl)].filter(Boolean));
  for (const value of Array.isArray(allowedOrigins) ? allowedOrigins : []) {
    const origin = originOf(value);
    if (origin) origins.add(origin);
  }

  if (!originOf(targetUrl)) {
    throw new Error('NAVIGATION_BOUNDARY_TARGET_INVALID: target URL must have a valid HTTP(S) origin.');
  }

  if (page?.context && typeof page.context().newCDPSession === 'function') {
    const session = await page.context().newCDPSession(page);
    try { await session.send('Network.enable'); } catch {}
    await session.send('Fetch.enable', {
      patterns: [{urlPattern:'*',resourceType:'Document',requestStage:'Request'}]
    });

    const handlePaused = async event => {
      const resourceType = String(event.resourceType || '').toLowerCase();
      if (resourceType === 'document' && !origins.has(originOf(event.request?.url))) {
        await onBlocked({
          url:event.request?.url || '',
          origin:originOf(event.request?.url),
          method:event.request?.method || null,
          frameUrl:null
        });
        try {
          await session.send('Fetch.failRequest', {
            requestId:event.requestId,
            errorReason:'BlockedByClient'
          });
        } catch {}
        return;
      }

      try {
        await session.send('Fetch.continueRequest', {requestId:event.requestId});
      } catch {}
    };

    session.on('Fetch.requestPaused', handlePaused);
    return {
      origins,
      async dispose(){
        try { await session.send('Fetch.disable'); } catch {}
        try { await session.detach(); } catch {}
      }
    };
  }

  const owner = context || page;
  if (!owner || typeof owner.route !== 'function') {
    throw new Error('NAVIGATION_BOUNDARY_OWNER_INVALID: route() is required.');
  }

  await owner.route('**/*', async route => {
    const request = route.request();
    if (request.isNavigationRequest() || request.resourceType() === 'document') {
      if (!origins.has(originOf(request.url()))) {
        await onBlocked({
          url:request.url(),
          origin:originOf(request.url()),
          method:request.method(),
          frameUrl:request.frame()?.url() || null
        });
        try { await route.abort('blockedbyclient'); } catch {}
        return;
      }
    }
    try { await route.continue(); } catch {}
  });

  return {origins,dispose:async()=>{}};
}
