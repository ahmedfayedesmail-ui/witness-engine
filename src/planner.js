import { resolvePersona } from './personas.js';

const DEFAULT_ORDER = ['guest','customer','seller','admin','owner','unauthorized','mobile','rtl'];

export function choosePersonas({ requested = ['guest'], repository = null } = {}) {
  const names = requested.flatMap(v => String(v).split(',').map(s => s.trim()).filter(Boolean));
  if (!names.length || names.includes('auto')) {
    const discovered = new Set(repository?.roles || []);
    const selected = ['guest'];
    for (const role of DEFAULT_ORDER.slice(1)) {
      if (role === 'mobile' || role === 'rtl') continue;
      if (discovered.has(role) || discovered.has('vendor') && role === 'seller') selected.push(role);
    }
    selected.push('mobile', 'rtl');
    return selected.map(resolvePersona);
  }
  return [...new Set(names)].map(resolvePersona);
}

function actionMatchesPreferred(action, preferred) {
  if (!preferred) return false;
  const text = String(action.text || action.aria || action.href || '').trim().toLowerCase();
  const expected = String(preferred.text || '').trim().toLowerCase();
  if (!expected) return false;
  const textMatch = preferred.match === 'exact' ? text === expected : text.includes(expected);
  const kindMatch = !preferred.kind || String(action.kind || '') === preferred.kind;
  const hrefMatch = !preferred.href || String(action.href || '') === String(preferred.href);
  return textMatch && kindMatch && hrefMatch;
}

export function prioritizeActions(actions = [], {preferredActions = []} = {}) {
  const score = (action) => {
    let value = 0;
    const label = `${String(action.aria || '').trim()} ${String(action.text || '').trim()}`.trim();
    const preferredIndex = preferredActions.findIndex(preferred => actionMatchesPreferred(action, preferred));
    if (preferredIndex >= 0) value += (preferredActions.length - preferredIndex) * 1000;
    if (/\b(?:close)\b.*\b(?:banner|dialog|modal|overlay|notice|welcome)\b/i.test(label)) value += 140;
    if (/\b(?:dismiss|accept|agree|allow|got it|consent)\b/i.test(label)) value += 120;
    if (action.kind === 'safe-candidate') value += 50;
    if (action.kind === 'link-navigation') value += 40;
    if (action.selector) value += 10;
    if (/^https?:\/\//i.test(action.href || '')) value -= 20;
    if (action.href) value += 5;
    if (/menu|details|learn more|next|previous|filter|sort/i.test(label)) value += 4;
    return value;
  };
  return [...actions].sort((a,b) => score(b) - score(a));
}
