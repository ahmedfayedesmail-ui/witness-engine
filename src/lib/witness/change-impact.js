function normalize(value='') { return String(value || '').toLowerCase().replaceAll('\\','/'); }
const SIGNALS = [
  ['auth', ['auth','login','session','rbac','role','permission','identity']],
  ['commerce', ['checkout','payment','cart','order','refund','shipping','coupon','promotion','gift']],
  ['inventory', ['inventory','stock','variant','sku','warehouse']],
  ['role-surface', ['admin','seller','vendor','owner','dashboard']],
  ['localization', ['locale','i18n','localization','translation','rtl','language']],
  ['notifications', ['notification','email','push','webhook']],
  ['search', ['search','discovery','recommendation']],
  ['tests', ['test','spec','playwright','cypress']]
];
function fileSignals(file) {
  const text = normalize(file);
  return SIGNALS.filter(([,terms]) => terms.some(term => text.includes(term))).map(([name]) => name);
}
function routeTokens(route='') {
  return normalize(route).split(/[^a-z0-9]+/).filter(v => v.length >= 3);
}
function routeMatch(file, route) {
  const f = normalize(file);
  const tokens = routeTokens(route);
  return tokens.some(token => f.includes(token));
}
export function buildChangeImpact({ changedFiles=[], repository=null, stateModel=null }={}) {
  const files = [...new Set(changedFiles.map(String).filter(Boolean))];
  const surfaces = new Map();
  for (const file of files) {
    for (const signal of fileSignals(file)) {
      if (!surfaces.has(signal)) surfaces.set(signal, []);
      surfaces.get(signal).push(file);
    }
  }
  const allRoutes = [...new Set([...(repository?.routes || []), ...((stateModel?.states || []).map(s => s.route))])];
  const affectedRoutes = allRoutes.filter(route => files.some(file => routeMatch(file, route))).sort();
  const recommendedPersonas = new Set(['guest','mobile','rtl']);
  const reasons = [];
  for (const signal of surfaces.keys()) {
    if (signal === 'auth' || signal === 'role-surface') ['customer','seller','admin','owner','unauthorized'].forEach(p => recommendedPersonas.add(p));
    if (signal === 'commerce' || signal === 'inventory') ['customer','seller'].forEach(p => recommendedPersonas.add(p));
    if (signal === 'notifications') ['customer','seller','admin'].forEach(p => recommendedPersonas.add(p));
    if (signal === 'localization') ['mobile','rtl'].forEach(p => recommendedPersonas.add(p));
    reasons.push(`${signal}: ${surfaces.get(signal).length} changed file(s)`);
  }
  const riskScore = Math.min(100,
    files.length * 3 +
    (surfaces.has('auth') ? 25 : 0) +
    (surfaces.has('commerce') ? 30 : 0) +
    (surfaces.has('inventory') ? 20 : 0) +
    (surfaces.has('role-surface') ? 20 : 0) +
    (surfaces.has('notifications') ? 10 : 0) +
    (surfaces.has('localization') ? 8 : 0)
  );
  const riskBand = riskScore >= 70 ? 'high' : riskScore >= 35 ? 'medium' : 'low';
  return {
    schema: 'witness-change-impact.v1',
    changedFiles: files,
    riskScore,
    riskBand,
    affectedSurfaces: Object.fromEntries([...surfaces.entries()].map(([k,v]) => [k,[...new Set(v)].sort()])),
    affectedRoutes,
    recommendedPersonas: [...recommendedPersonas].sort(),
    reasons
  };
}
