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

export function prioritizeActions(actions = []) {
  const score = (action) => {
    let value = 0;
    if (action.kind === 'safe-candidate') value += 50;
    if (action.kind === 'link-navigation') value += 40;
    if (action.selector) value += 10;
    if (action.href) value += 5;
    if (/menu|details|learn more|next|previous|filter|sort/i.test(action.text || action.aria || '')) value += 4;
    return value;
  };
  return [...actions].sort((a,b) => score(b) - score(a));
}
