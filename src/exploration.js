import { BLOCKED_ACTION_TERMS, HUMAN_GATE_ACTION_TERMS, SAFE_ACTION_TERMS } from './personas.js';

function normalize(value='') { return String(value).trim().replace(/\s+/g,' ').slice(0,160); }
function escCss(value='') { return String(value).replaceAll('\\','\\\\').replaceAll('"','\\"'); }

export function classifyAction(label, tag='button') {
  const value=normalize(label);
  if(!value) return 'unknown';
  if(BLOCKED_ACTION_TERMS.test(value)) return 'blocked-destructive';
  if(HUMAN_GATE_ACTION_TERMS.test(value)) return 'blocked-human-gate';
  if(/\bclose\b.*\b(?:banner|dialog|modal|overlay|notice|welcome)\b/i.test(value)) return 'safe-candidate';
  if(/\b(?:dismiss|accept|agree|allow|got it|consent)\b/i.test(value)) return 'safe-candidate';
  if(SAFE_ACTION_TERMS.test(value)) return 'safe-candidate';
  if(tag==='a') return 'link-navigation';
  return 'review-required';
}

export function selectorForAction(item) {
  if(item?.href && item.tag==='a') return `a[href="${escCss(item.href)}"]`;
  if(item?.id) return `#${escCss(item.id)}`;
  if(item?.testId) return `[data-testid="${escCss(item.testId)}"]`;
  if(item?.aria) return `[aria-label="${escCss(item.aria)}"]`;
  if(Number.isInteger(item?.locatorIndex)) return `a[href],button,[role="button"] >> nth=${item.locatorIndex}`;
  return null;
}

export async function collectActionInventory(page) {
  return page.locator('a[href],button,[role="button"]').evaluateAll(nodes => nodes.map((node,index)=>{
    const rect=node.getBoundingClientRect();
    const style=getComputedStyle(node);
    const visible=rect.width>0 && rect.height>0 && style.visibility!=='hidden' && style.display!=='none' && !node.hasAttribute('hidden');
    return {
    index,
    locatorIndex:index,
    visible,
    tag:node.tagName.toLowerCase(),
    id:node.id || '',
    testId:node.getAttribute('data-testid') || '',
    text:(node.textContent || '').trim().replace(/\s+/g,' ').slice(0,160),
    aria:node.getAttribute('aria-label') || '',
    href:node.getAttribute('href') || '',
    type:node.getAttribute('type') || '',
    disabled:Boolean(node.disabled || node.getAttribute('aria-disabled') === 'true')
    };
  }));
}

function actionLabel(item) {
  return normalize([item?.aria, item?.text].filter(Boolean).join(' '));
}

function safeActionPriority(item) {
  const label=actionLabel(item);
  if(/\b(?:dismiss|accept|agree|allow|got it|consent)\b/i.test(label)) return 0;
  if(item.kind==='safe-candidate') return 10;
  if(item.kind==='link-navigation' && /^https?:\/\//i.test(item.href || '')) return 30;
  return 20;
}

export function navigationOrigin(href, currentUrl) {
  try {
    const resolved = new URL(String(href || ''), String(currentUrl || ''));
    if (!['http:','https:'].includes(resolved.protocol)) return null;
    return resolved.origin;
  } catch {
    return null;
  }
}

export function isNavigationAllowed(href, currentUrl, allowedOrigins=[]) {
  const origin = navigationOrigin(href, currentUrl);
  if (!origin) return false;
  const currentOrigin = navigationOrigin('.', currentUrl);
  const configuredOrigins = new Set(
    (Array.isArray(allowedOrigins) ? allowedOrigins : [])
      .map(value => { try { return new URL(String(value)).origin; } catch { return null; } })
      .filter(Boolean)
  );
  if (currentOrigin) configuredOrigins.add(currentOrigin);
  return configuredOrigins.has(origin);
}

export function selectSafeActions(inventory, limit=12, {currentUrl=null, allowedOrigins=[]}={}) {
  const scored=[];
  for(const [sourceIndex,item] of inventory.entries()){
    if(item.disabled || item.visible === false) continue;
    const label=actionLabel(item);
    const kind=classifyAction(label,item.tag);
    if(kind==='safe-candidate' || kind==='link-navigation'){
      if(kind==='link-navigation' && currentUrl && !isNavigationAllowed(item.href, currentUrl, allowedOrigins)) continue;
      scored.push({ ...item, kind, selector:selectorForAction(item), _sourceIndex:sourceIndex });
    }
  }
  scored.sort((a,b)=>safeActionPriority(a)-safeActionPriority(b) || a._sourceIndex-b._sourceIndex);
  return scored.slice(0,limit).map(({_sourceIndex,...item})=>item);
}

function isTransientNavigationError(error){
  const message=String(error?.message||error||'');
  return /execution context was destroyed|target closed|frame was detached|most likely because of a navigation/i.test(message);
}

export async function snapshotPage(page, { retries=3, retryDelayMs=100 } = {}) {
  let lastError=null;
  for(let attempt=0; attempt<=retries; attempt++){
    try{
      return await page.evaluate(() => {
        const text=(document.body?.innerText || '').replace(/\s+/g,' ').trim();
        let hash=0; for(let i=0;i<text.length;i+=1) hash=((hash<<5)-hash+text.charCodeAt(i))|0;
        const visibleButtons=[...document.querySelectorAll('a[href],button,[role="button"]')].filter(el=>{const r=el.getBoundingClientRect(); return r.width>0 && r.height>0;});
        const formCount=document.querySelectorAll('form').length;
        const active=document.activeElement;
        const storageKeys=[]; try{storageKeys.push(...Object.keys(localStorage||{}).slice(0,60));}catch{}
        let state='neutral';
        if(/forbidden|access denied|permission denied|403/i.test(text)) state='forbidden';
        else if(/sign in|log in|login|authentication required|session expired/i.test(text)) state='auth-required';
        else if(/page not found|404|not found/i.test(text)) state='not-found';
        else if(/error|failed|failure|invalid|something went wrong/i.test(text)) state='error';
        else if(/success|successful|saved|completed|created|updated|welcome|thank you/i.test(text)) state='success';
        return {
          url:location.href,
          title:document.title,
          text:text.slice(0,5000),
          textHash:String(hash>>>0),
          state,
          viewport:{width:innerWidth,height:innerHeight},
          interactiveCount:visibleButtons.length,
          formCount,
          focusedElement:active?.tagName ? { tag:active.tagName.toLowerCase(), id:active.id || '', aria:active.getAttribute?.('aria-label') || '' } : null,
          localStorageKeys:[...new Set(storageKeys)].sort(),
          documentLanguage:String(document.documentElement?.getAttribute('lang') || document.documentElement?.lang || ''),
          documentDirection:String(document.documentElement?.getAttribute('dir') || document.documentElement?.dir || getComputedStyle(document.documentElement || document.body).direction || ''),
          documentOverflow:{scrollWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth,overflowX:document.documentElement.scrollWidth-document.documentElement.clientWidth}
        };
      });
    } catch(error){
      lastError=error;
      if(!isTransientNavigationError(error) || attempt>=retries) throw error;
      try{ await page.waitForTimeout(retryDelayMs); }catch{}
    }
  }
  throw lastError || new Error('Page snapshot failed.');
}

function settlementKey(snapshot) {
  return [
    snapshot?.url || '',
    snapshot?.textHash || '',
    snapshot?.state || '',
    snapshot?.interactiveCount || 0,
    snapshot?.formCount || 0,
    snapshot?.documentLanguage || '',
    snapshot?.documentDirection || '',
    snapshot?.documentOverflow?.scrollWidth || 0,
    snapshot?.documentOverflow?.clientWidth || 0
  ].join('|');
}

/**
 * Wait for a bounded period until the observable page state is stable across
 * consecutive snapshots. This intentionally avoids fixed sleeps as the
 * decision mechanism and does not use MutationObserver.
 */
export async function settlePage(page, { maxWaitMs = 1200, intervalMs = 150, stableSamples = 2 } = {}) {
  const startedAt = Date.now();
  let attempts = 0;
  let stableCount = 1;
  let previous = await snapshotPage(page);

  while (Date.now() - startedAt < maxWaitMs) {
    await page.waitForTimeout(intervalMs);
    const current = await snapshotPage(page);
    attempts += 1;

    if (settlementKey(current) === settlementKey(previous)) {
      stableCount += 1;
    } else {
      stableCount = 1;
      previous = current;
    }

    if (stableCount >= stableSamples) {
      return {
        snapshot: current,
        settlement: {
          schema: 'witness-page-settlement.v1',
          stable: true,
          attempts,
          stableSamples,
          intervalMs,
          elapsedMs: Date.now() - startedAt
        }
      };
    }

    previous = current;
  }

  return {
    snapshot: previous,
    settlement: {
      schema: 'witness-page-settlement.v1',
      stable: false,
      attempts,
      stableSamples,
      intervalMs,
      elapsedMs: Date.now() - startedAt
    }
  };
}
