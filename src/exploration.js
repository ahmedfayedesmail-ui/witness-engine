import { BLOCKED_ACTION_TERMS, HUMAN_GATE_ACTION_TERMS, SAFE_ACTION_TERMS } from './personas.js';

function normalize(value='') { return String(value).trim().replace(/\s+/g,' ').slice(0,160); }
function escCss(value='') { return String(value).replaceAll('\\','\\\\').replaceAll('"','\\"'); }

function isSafeUiControlLabel(value='', tag='button') {
  const label=normalize(value);
  if(!label) return false;
  if(SAFE_ACTION_TERMS.test(label)) return true;

  // Accessible names often describe the control ("Open search", "Open Sidenav")
  // while visible text contains only an icon name ("search", "menu"). Recognize
  // common, read-only UI-control verbs without treating arbitrary buttons as safe.
  const safeControlVerb=/^(?:open|show|hide|toggle|expand|collapse)\b/i.test(label);
  const safeControlObject=/\b(?:menu|search|navigation|side\s?nav|sidenav|sidebar|filter|sort|dialog|modal|panel|drawer|accordion|details|help|information|product)\b/i.test(label);
  if(safeControlVerb && safeControlObject) return true;

  // Read-only details controls frequently use a longer accessible name.
  // A navigation link labelled "Product details" remains navigation; only a
  // non-link control with that label is classified as a safe in-place action.
  return tag !== 'a' && /\b(?:more information|view details|product details|learn more|show details)\b/i.test(label);
}

export function classifyAction(label, tag='button', href='') {
  const value=normalize(label);
  if(!value) return 'unknown';
  // Deny rules always win over positive read-only hints, including when the
  // accessible name combines a safe verb with a destructive destination.
  if(BLOCKED_ACTION_TERMS.test(value)) return 'blocked-destructive';
  if(HUMAN_GATE_ACTION_TERMS.test(value)) return 'blocked-human-gate';
  if(tag==='a' && /^(?:javascript|data|blob|file|mailto|tel):/i.test(String(href || ''))) return 'blocked-unsafe-navigation';
  if(/\bclose\b.*\b(?:banner|dialog|modal|overlay|notice|welcome)\b/i.test(value)) return 'safe-candidate';
  if(/\b(?:dismiss|accept|agree|allow|got it|consent)\b/i.test(value)) return 'safe-candidate';
  if(isSafeUiControlLabel(value,tag)) return 'safe-candidate';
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
  return page.locator('a[href],button,[role="button"]').evaluateAll(nodes => {
    const isRendered = node => {
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;

      let effectiveOpacity = 1;
      let current = node;
      while (current && current.nodeType === 1) {
        const style = getComputedStyle(current);
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          style.visibility === 'collapse' ||
          style.contentVisibility === 'hidden' ||
          current.hasAttribute('hidden') ||
          current.hasAttribute('inert') ||
          current.getAttribute('aria-hidden') === 'true'
        ) return false;

        const opacity = Number.parseFloat(style.opacity || '1');
        if (Number.isFinite(opacity)) effectiveOpacity *= Math.max(0, Math.min(1, opacity));
        if (effectiveOpacity <= 0.01) return false;
        current = current.parentElement;
      }

      return getComputedStyle(node).pointerEvents !== 'none' && effectiveOpacity > 0.01;
    };

    return nodes.map((node, index) => ({
      index,
      locatorIndex: index,
      visible: isRendered(node),
      tag: node.tagName.toLowerCase(),
      role: node.getAttribute('role') || '',
      id: node.id || '',
      testId: node.getAttribute('data-testid') || '',
      text: (node.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 160),
      accessibleLabel: (node.getAttribute('aria-label') || node.innerText || node.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 160),
      aria: node.getAttribute('aria-label') || '',
      href: node.getAttribute('href') || '',
      type: node.getAttribute('type') || '',
      disabled: Boolean(node.disabled || node.getAttribute('aria-disabled') === 'true')
    }));
  });
}

function actionLabel(item) {
  // Keep the primary accessible name intact for prioritization. The classifier
  // separately considers accessible name and visible text as independent aliases.
  return normalize(item?.aria || item?.accessibleLabel || item?.text || item?.href || '');
}

function classifyInventoryAction(item) {
  const labels=[item?.aria,item?.accessibleLabel,item?.text].map(normalize).filter(Boolean);
  const combined=normalize(labels.join(' '));
  const classifications=[classifyAction(combined,item?.tag,item?.href),...labels.map(label=>classifyAction(label,item?.tag,item?.href))];

  // A single deny signal across any alias must veto otherwise-safe aliases.
  for(const denied of ['blocked-destructive','blocked-human-gate','blocked-unsafe-navigation']){
    if(classifications.includes(denied)) return denied;
  }
  if(classifications.includes('safe-candidate')) return 'safe-candidate';
  if(item?.tag==='a') return 'link-navigation';
  return labels.length ? 'review-required' : 'unknown';
}

function safeActionPriority(item) {
  const label=actionLabel(item);
  if(/\b(?:dismiss|accept|agree|allow|got it|consent)\b/i.test(label)) return 0;
  if(item.kind==='safe-candidate') return 10;
  if(item.kind==='link-navigation' && /^https?:\/\//i.test(item.href || '')) return 30;
  return 20;
}

export function selectSafeActions(inventory, limit=12) {
  const scored=[];
  for(const [sourceIndex,item] of inventory.entries()){
    if(item.disabled || item.visible === false) continue;
    const kind=classifyInventoryAction(item);
    if(kind==='safe-candidate' || kind==='link-navigation'){
      scored.push({ ...item, kind, selector:selectorForAction(item), _sourceIndex:sourceIndex });
    }
  }
  scored.sort((a,b)=>safeActionPriority(a)-safeActionPriority(b) || a._sourceIndex-b._sourceIndex);
  return scored.slice(0,limit).map(({_sourceIndex,...item})=>item);
}

export async function snapshotPage(page) {
  return page.evaluate(() => {
    const text=(document.body?.innerText || '').replace(/\s+/g,' ').trim();
    let hash=0; for(let i=0;i<text.length;i+=1) hash=((hash<<5)-hash+text.charCodeAt(i))|0;
    const isRendered = node => {
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;

      let effectiveOpacity = 1;
      let current = node;
      while (current && current.nodeType === 1) {
        const style = getComputedStyle(current);
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          style.visibility === 'collapse' ||
          style.contentVisibility === 'hidden' ||
          current.hasAttribute('hidden') ||
          current.hasAttribute('inert') ||
          current.getAttribute('aria-hidden') === 'true'
        ) return false;

        const opacity = Number.parseFloat(style.opacity || '1');
        if (Number.isFinite(opacity)) effectiveOpacity *= Math.max(0, Math.min(1, opacity));
        if (effectiveOpacity <= 0.01) return false;
        current = current.parentElement;
      }

      return getComputedStyle(node).pointerEvents !== 'none' && effectiveOpacity > 0.01;
    };
    const visibleButtons = [...document.querySelectorAll('a[href],button,[role="button"]')].filter(isRendered);
    const effectiveOpacityOf = node => {
      let value = 1;
      let current = node;
      while (current && current.nodeType === 1) {
        const opacity = Number.parseFloat(getComputedStyle(current).opacity || '1');
        if (Number.isFinite(opacity)) value *= Math.max(0, Math.min(1, opacity));
        current = current.parentElement;
      }
      return value;
    };
    const interactiveSignature = visibleButtons.map(el => [
      el.tagName.toLowerCase(),
      el.id || '',
      el.getAttribute('aria-label') || '',
      (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 120),
      el.getAttribute('href') || '',
      'opacity=' + effectiveOpacityOf(el).toFixed(3)
    ].join('|')).sort().join('\n');
    let interactiveHash = 0;
    for (let i = 0; i < interactiveSignature.length; i += 1) {
      interactiveHash = ((interactiveHash << 5) - interactiveHash + interactiveSignature.charCodeAt(i)) | 0;
    }
    const formCount=document.querySelectorAll('form').length;
    const dialogs=[...document.querySelectorAll('[role="dialog"],[role="alertdialog"],dialog[open],[aria-modal="true"]')]
      .filter(isRendered)
      .map(node=>{
        const labelledBy=String(node.getAttribute('aria-labelledby')||'')
          .split(/\s+/)
          .map(id=>document.getElementById(id)?.innerText||document.getElementById(id)?.textContent||'')
          .join(' ')
          .trim()
          .replace(/\s+/g,' ')
          .slice(0,160);
        return {
          role:node.getAttribute('role')||(node.tagName.toLowerCase()==='dialog'?'dialog':''),
          label:(node.getAttribute('aria-label')||labelledBy||node.getAttribute('title')||'').trim().replace(/\s+/g,' ').slice(0,160),
          text:(node.innerText||node.textContent||'').trim().replace(/\s+/g,' ').slice(0,1200)
        };
      });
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
      interactiveHash:String(interactiveHash >>> 0),
      formCount,
      dialogs,
      focusedElement:active?.tagName ? { tag:active.tagName.toLowerCase(), id:active.id || '', aria:active.getAttribute?.('aria-label') || '' } : null,
      localStorageKeys:[...new Set(storageKeys)].sort(),
      documentLanguage:String(document.documentElement?.getAttribute('lang') || document.documentElement?.lang || ''),
      documentDirection:String(document.documentElement?.getAttribute('dir') || document.documentElement?.dir || getComputedStyle(document.documentElement || document.body).direction || ''),
      documentOverflow:{scrollWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth,overflowX:document.documentElement.scrollWidth-document.documentElement.clientWidth}
    };
  });
}


function settlementKey(snapshot) {
  return [
    snapshot?.url || '',
    snapshot?.textHash || '',
    snapshot?.state || '',
    snapshot?.interactiveCount || 0,
    snapshot?.interactiveHash || '',
    snapshot?.formCount || 0,
    JSON.stringify(snapshot?.dialogs || []),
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

function isTransientNavigationContextError(error) {
  const message = String(error?.message || error || '');
  return /execution context was destroyed.*navigation|most likely because of a navigation|cannot find context with specified id|execution context was destroyed|frame was detached|navigating frame was detached/i.test(message);
}

function snapshotOrigin(snapshot) {
  try { return new URL(String(snapshot?.url || '')).origin; }
  catch { return null; }
}

async function snapshotAfterNavigationSettles(page, { expectedOrigin = null, maxRetries = 3, retryDelayMs = 50 } = {}) {
  let navigationRetries = 0;
  while (true) {
    try {
      const snapshot = await snapshotPage(page);
      if (expectedOrigin && snapshotOrigin(snapshot) !== expectedOrigin) {
        throw new Error('Page snapshot origin differs from the authorized scan origin after navigation');
      }
      return { snapshot, navigationRetries };
    } catch (error) {
      if (!isTransientNavigationContextError(error) || navigationRetries >= maxRetries) throw error;
      navigationRetries += 1;
      await page.waitForTimeout(Math.min(retryDelayMs * navigationRetries, 150)).catch(() => {});
    }
  }
}

export function isTransientNavigationError(error) {
  return isTransientNavigationContextError(error);
}

export async function settlePage(page, { maxWaitMs = 1200, intervalMs = 150, stableSamples = 2, expectedOrigin = null } = {}) {
  const startedAt = Date.now();
  let attempts = 0;
  let navigationRetries = 0;
  let stableCount = 0;
  let previous = null;

  while (Date.now() - startedAt < maxWaitMs) {
    if (previous) await page.waitForTimeout(intervalMs);

    let observed;
    try {
      observed = await snapshotAfterNavigationSettles(page, { expectedOrigin });
    } catch (error) {
      if (!isTransientNavigationContextError(error)) throw error;
      attempts += 1;
      continue;
    }

    navigationRetries += observed.navigationRetries;
    attempts += observed.navigationRetries + (previous ? 1 : 0);
    const current = observed.snapshot;

    if (!previous || settlementKey(current) !== settlementKey(previous)) {
      stableCount = 1;
      previous = current;
    } else {
      stableCount += 1;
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
          navigationRetries,
          elapsedMs: Date.now() - startedAt
        }
      };
    }
  }

  if (!previous) throw new Error('PAGE_SETTLEMENT_UNOBSERVABLE: page never produced a readable snapshot.');

  return {
    snapshot: previous,
    settlement: {
      schema: 'witness-page-settlement.v1',
      stable: false,
      attempts,
      stableSamples,
      intervalMs,
      navigationRetries,
      elapsedMs: Date.now() - startedAt
    }
  };
}

export async function withNavigationContextRetry(page, operation, {
  expectedOrigin = null,
  expectedUrl = null,
  maxRetries = 3,
  retryDelayMs = 50,
  maxWaitMs = 1200,
  intervalMs = 100,
  stableSamples = 2
} = {}) {
  if (typeof operation !== 'function') throw new TypeError('Page read operation must be a function.');
  let navigationRetries = 0;
  let latestSettlement = null;
  let lastExpectedUrl = expectedUrl;

  while (true) {
    const beforeUrl = String(page.url() || '');
    const beforeOrigin = snapshotOrigin({url:beforeUrl});
    if (expectedOrigin && beforeOrigin !== expectedOrigin) {
      throw new Error('Page URL differs from the authorized scan origin before DOM read');
    }

    if (lastExpectedUrl && beforeUrl !== lastExpectedUrl) {
      if (navigationRetries >= maxRetries) {
        throw new Error('Page did not stabilize within the authorized navigation retry budget');
      }
      navigationRetries += 1;
      latestSettlement = await settlePage(page, { maxWaitMs, intervalMs, stableSamples, expectedOrigin });
      navigationRetries += latestSettlement.settlement.navigationRetries;
      lastExpectedUrl = latestSettlement.snapshot.url;
      continue;
    }

    try {
      const value = await operation();
      const afterUrl = String(page.url() || '');
      const afterOrigin = snapshotOrigin({url:afterUrl});
      if (expectedOrigin && afterOrigin !== expectedOrigin) {
        throw new Error('Page snapshot origin differs from the authorized scan origin after navigation');
      }

      if (afterUrl !== beforeUrl) {
        if (navigationRetries >= maxRetries) {
          throw new Error('Page did not stabilize within the authorized navigation retry budget');
        }
        navigationRetries += 1;
        latestSettlement = await settlePage(page, { maxWaitMs, intervalMs, stableSamples, expectedOrigin });
        navigationRetries += latestSettlement.settlement.navigationRetries;
        lastExpectedUrl = latestSettlement.snapshot.url;
        continue;
      }

      return {
        value,
        snapshot:latestSettlement?.snapshot || null,
        settlement:latestSettlement?.settlement || null,
        navigationRetries
      };
    } catch (error) {
      if (!isTransientNavigationContextError(error) || navigationRetries >= maxRetries) throw error;
      navigationRetries += 1;
      latestSettlement = await settlePage(page, { maxWaitMs, intervalMs, stableSamples, expectedOrigin });
      navigationRetries += latestSettlement.settlement.navigationRetries;
      lastExpectedUrl = latestSettlement.snapshot.url;
      await page.waitForTimeout(Math.min(retryDelayMs * navigationRetries, 150)).catch(() => {});
    }
  }
}

export async function withNavigationRecovery(page, operation, {
  maxWaitMs = 1500,
  intervalMs = 100,
  stableSamples = 2,
  expectedOrigin = null,
  expectedUrl = null
} = {}) {
  const startUrl = String(page.url() || '');
  const origin = expectedOrigin || snapshotOrigin({url:startUrl});
  const result = await withNavigationContextRetry(page, operation, {
    expectedOrigin: origin,
    expectedUrl: expectedUrl || startUrl || null,
    maxWaitMs,
    intervalMs,
    stableSamples,
    retryDelayMs: Math.max(0, Math.floor(intervalMs / 2))
  });
  return {
    value: result.value,
    recovered: result.navigationRetries > 0,
    snapshot: result.snapshot,
    settlement: result.settlement
  };
}
