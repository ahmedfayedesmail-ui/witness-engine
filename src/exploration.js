import { BLOCKED_ACTION_TERMS, SAFE_ACTION_TERMS } from './personas.js';
import { defaultSafetyPolicy } from './policy.js';
import { classifyUiClaim } from './ui-claims.js';

function normalize(value='') { return String(value).trim().replace(/\s+/g,' ').slice(0,160); }
function escCss(value='') { return String(value).replaceAll('\\','\\\\').replaceAll('"','\\"'); }
function escRegex(value='') { return String(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'); }

// Destructive intent in common non-English UI languages. Latin and Cyrillic terms must start
// a word; CJK and Arabic terms (which take attached prefixes such as ال) match anywhere.
// Matching errs toward blocking.
const MULTILINGUAL_BLOCKED_TERMS=[
  'eliminar','borrar','pagar','comprar','confirmar','enviar','cancelar','guardar','cerrar sesión','suscribir','publicar','reembols','transferir',
  'supprimer','effacer','payer','acheter','commander','valider','envoyer','annuler','enregistrer','déconnexion','se déconnecter','abonner','publier','rembourser','virement',
  'löschen','entfernen','bezahlen','kaufen','bestellen','bestätigen','senden','absenden','abbrechen','kündigen','speichern','abmelden','abonnieren','veröffentlichen','überweisen',
  'excluir','apagar','sair','assinar',
  'elimina','cancella','paga','acquista','conferma','invia','annulla','salva','esci',
  'verwijderen','betalen','kopen','bevestigen','verzenden','opzeggen','uitloggen',
  'удалить','оплатить','купить','подтвердить','отправить','отменить','выйти',
  'حذف','ادفع','دفع','شراء','اشتر','تأكيد','أرسل','إرسال','إلغاء','تسجيل الخروج',
  '削除','删除','支付','购买','購入','确认','確認','提交','送信','取消','キャンセル','退出','ログアウト',
  '삭제','결제','구매','확인','전송','취소','로그아웃'
];

function termsPattern(terms) {
  const unique=[...new Set(terms.map(term=>normalize(term).toLowerCase()).filter(Boolean))];
  if(!unique.length) return null;
  const parts=unique.map(term=>/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}]/u.test(term) ? escRegex(term) : '(?<![\\p{L}\\p{N}])'+escRegex(term));
  return new RegExp('(?:'+parts.join('|')+')','iu');
}
const MULTILINGUAL_BLOCKED=termsPattern(MULTILINGUAL_BLOCKED_TERMS);
const DEFAULT_POLICY_TERMS=defaultSafetyPolicy().blockedTerms;
const policyPatterns=new Map();
function policyPattern(terms=DEFAULT_POLICY_TERMS) {
  const key=terms.join('\u0000');
  if(!policyPatterns.has(key)) policyPatterns.set(key,termsPattern(terms));
  return policyPatterns.get(key);
}

// Consent controls are safe to dismiss only when the label says what is being dismissed.
// A bare "Accept" or "Allow" can accept an invitation or grant a permission, so it is left
// for review.
const CONSENT_ACTION=/\b(?:accept|agree|allow|consent|ok|okay)\b/i;
const CONSENT_CONTEXT=/\b(?:cookies?|privacy (?:notice|banner|message)|tracking)\b/i;
const DISMISS_ACTION=/\b(?:dismiss|got it|no thanks)\b/i;
function isConsentDismissal(value) {
  return DISMISS_ACTION.test(value) || (CONSENT_ACTION.test(value) && CONSENT_CONTEXT.test(value));
}

function isBlockedText(value, blockedTerms) {
  if(!value) return false;
  return BLOCKED_ACTION_TERMS.test(value) || MULTILINGUAL_BLOCKED.test(value) || Boolean(policyPattern(blockedTerms)?.test(value));
}

// Links are judged by where they go as well as what they say: /account/delete, ?action=logout
// and javascript: URLs are never auto-clicked.
function hrefIntent(href, blockedTerms) {
  const value=String(href||'').trim();
  if(!value) return null;
  if(/^javascript:/i.test(value.replace(/[\u0000- ]+/g,''))) return 'review-required';
  let decoded=value;
  try { decoded=decodeURIComponent(value); } catch {}
  const words=decoded.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[/?#&=_.:+-]+/g,' ');
  return isBlockedText(words,blockedTerms) ? 'blocked-destructive' : null;
}

function classifyLabel(value, tag) {
  if(/\bclose\b.*\b(?:banner|dialog|modal|overlay|notice|welcome)\b/i.test(value)) return 'safe-candidate';
  if(isConsentDismissal(value)) return 'safe-candidate';
  if(SAFE_ACTION_TERMS.test(value)) return 'safe-candidate';
  if(tag==='a') return 'link-navigation';
  return 'review-required';
}

const KIND_RANK={'safe-candidate':0,'link-navigation':1,'review-required':2};

// Every label source counts: the aria-label, the visible text and the link target. Any one of
// them showing destructive intent blocks the control, whichever one the page exposes.
export function classifyAction(label, tag='button', {text='', href='', blockedTerms=DEFAULT_POLICY_TERMS}={}) {
  const labels=[...new Set([normalize(label),normalize(text)].filter(Boolean))];
  if(labels.some(value=>isBlockedText(value,blockedTerms))) return 'blocked-destructive';
  const linkIntent=tag==='a' ? hrefIntent(href,blockedTerms) : null;
  if(linkIntent) return linkIntent;
  if(!labels.length) return 'unknown';
  return labels.map(value=>classifyLabel(value,tag)).sort((a,b)=>KIND_RANK[a]-KIND_RANK[b])[0];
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

function safeActionPriority(item) {
  if(item.kind==='safe-candidate' && [item.aria,item.text].some(value=>isConsentDismissal(normalize(value)))) return 0;
  if(item.kind==='safe-candidate') return 10;
  if(item.kind==='link-navigation' && /^https?:\/\//i.test(item.href || '')) return 30;
  return 20;
}

export function selectSafeActions(inventory, limit=12, {blockedTerms=DEFAULT_POLICY_TERMS}={}) {
  const scored=[];
  for(const [sourceIndex,item] of inventory.entries()){
    if(item.disabled || item.visible === false) continue;
    const kind=classifyAction(item.aria || item.text,item.tag,{text:item.text,href:item.href,blockedTerms});
    if(kind==='safe-candidate' || kind==='link-navigation'){
      scored.push({ ...item, kind, selector:selectorForAction(item), _sourceIndex:sourceIndex });
    }
  }
  scored.sort((a,b)=>safeActionPriority(a)-safeActionPriority(b) || a._sourceIndex-b._sourceIndex);
  return scored.slice(0,limit).map(({_sourceIndex,...item})=>item);
}

// The in-page label is keyword-based: "No errors found" reads as an error and "Payment unsuccessful" as
// success. Error, success and neutral labels are re-read with the negation-aware classifier; access and
// not-found labels are kept. Text is capped at 5000 characters, so a cue past the cap keeps the in-page label.
export function refinedPageState(state, text) {
  if (!['error', 'success', 'neutral'].includes(state) || typeof text !== 'string') return state;
  const claim = classifyUiClaim(text, { extraSuccessCues: ['welcome'] });
  if (claim.errorSignal) return 'error';
  if (claim.affirmedSuccess) return state === 'error' ? 'success' : state;
  return text.length >= 5000 ? state : 'neutral';
}

export async function snapshotPage(page) {
  const snapshot = await page.evaluate(() => {
    const raw=document.body?.innerText || '';
    const text=raw.replace(/\s+/g,' ').trim();
    // Each whitespace run collapses to one character either way, so offsets match `text`: a run that held a
    // line break is recorded, so a reader can keep rendered lines apart (a toolbar badge, the next card).
    const lined=raw.replace(/\s+/g,ws=>ws.includes('\n')?'\n':' ').trim();
    const lineBreaks=[]; for(let i=0;i<lined.length&&i<5000&&lineBreaks.length<2000;i+=1) if(lined[i]==='\n') lineBreaks.push(i);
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
      lineBreaks,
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
  return snapshot && typeof snapshot === 'object' ? { ...snapshot, state: refinedPageState(snapshot.state, snapshot.text) } : snapshot;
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
