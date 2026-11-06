export function buildCoverage({ repository=null, pages=[], personas=[], mode='full', focus=null, changedFiles=[], startUrl=null } = {}) {
  const discovered = new Set((repository?.routes || []).map(String));
  const explored = new Set(pages.map(p => String(p.url)));
  const byPersona = {};
  for(const persona of personas){
    const rows = pages.filter(p => p.persona === persona.id);
    const routes = new Set(rows.map(p => String(p.url)));
    byPersona[persona.id] = {
      pagesVisited: rows.length,
      uniqueRoutes: routes.size,
      interactiveActions: rows.reduce((n,p)=>n+(p.actions?.length||0),0),
      transitions: rows.reduce((n,p)=>n+(p.transitions?.length||0),0),
      routes: [...routes].sort()
    };
  }
  const discoveredResolved = [...discovered].map(r => { try { return new URL(r, startUrl || 'http://witness.local'); } catch { return null; } }).filter(Boolean);
  const discoveredPaths = new Set(discoveredResolved.map(u=>u.pathname));
  const exploredPaths = new Set([...explored].map(r=>{try{return new URL(r).pathname}catch{return r;}}));
  const covered = [...discoveredPaths].filter(x=>exploredPaths.has(x));
  const routeCoverage = discoveredPaths.size ? covered.length / discoveredPaths.size : null;
  return {
    schema:'witness-coverage.v1',
    mode,
    focus,
    changedFiles,
    repositoryRouteCandidates: discovered.size,
    exploredUrls: explored.size,
    routeCoverage,
    byPersona,
    uncoveredRoutePaths:[...discoveredPaths].filter(x=>!exploredPaths.has(x)).sort()
  };
}
