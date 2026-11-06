import crypto from 'node:crypto';

function hash(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 20);
}

function normalize(value='') {
  return String(value).trim().replace(/\s+/g,' ').slice(0,180);
}

function routeKey(url='') {
  try {
    const u=new URL(String(url));
    return u.pathname || '/';
  } catch {
    return String(url||'');
  }
}

function semanticState(snapshot={}) {
  return normalize(snapshot?.state || snapshot?.semanticState || 'unknown').toLowerCase();
}

function actionKey(action={}) {
  return [
    normalize(action.kind || 'unknown').toLowerCase(),
    normalize(action.text || action.aria || action.href || action.selector).toLowerCase()
  ].join('|');
}

function outcomeKey(snapshot={}) {
  if(!snapshot) return 'unknown';
  return [
    semanticState(snapshot),
    normalize(snapshot.url || '').toLowerCase(),
    normalize(snapshot.textHash || '').toLowerCase()
  ].join('|');
}

function sharedPair(items) {
  const personas=[...new Set(items.map(x=>x.persona).filter(Boolean))].sort();
  return personas.length > 1 ? personas : [];
}

/**
 * Deterministic cross-persona comparison over already observed states/actions.
 *
 * This does not decide that a difference is a defect. It records collision
 * candidates that require an explicit behavioral expectation or human review.
 */
export function analyzePersonaCollisions({ pages=[], stateModel=null } = {}) {
  const pageRows=Array.isArray(pages) ? pages : [];
  const states=Array.isArray(stateModel?.states)
    ? stateModel.states
    : pageRows.flatMap(page => [{
        persona:page.persona || 'unknown',
        route:routeKey(page.url),
        semanticState:semanticState(page),
        fingerprint:normalize(page.textHash || ''),
        personas:[page.persona || 'unknown']
      }]);

  const candidates=[];

  const byRoute = new Map();
  for(const state of states){
    const route=normalize(state.route || routeKey(state.urlExample || state.url));
    if(!route) continue;
    const personas=Array.isArray(state.personas) ? state.personas : [state.persona];
    const row={
      route,
      semanticState:normalize(state.semanticState || 'unknown').toLowerCase(),
      fingerprint:normalize(state.fingerprint || ''),
      personas:[...new Set(personas.filter(Boolean))]
    };
    if(!byRoute.has(route)) byRoute.set(route,[]);
    byRoute.get(route).push(row);
  }

  for(const [route, rows] of byRoute.entries()){
    const personaSet=[...new Set(rows.flatMap(r=>r.personas))].sort();
    if(personaSet.length < 2) continue;

    const stateShapes=new Set(rows.map(r=>`${r.semanticState}|${r.fingerprint}`));
    if(stateShapes.size > 1){
      const relevant=rows.filter(r=>r.personas.length);
      candidates.push({
        id:`persona-collision:${hash(`shared-state|${route}|${[...stateShapes].sort().join('||')}`)}`,
        type:'shared-route-state-divergence',
        route,
        personas:personaSet,
        observations:relevant.map(r=>({
          personas:r.personas.sort(),
          semanticState:r.semanticState,
          fingerprint:r.fingerprint || null
        })).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))),
        classification:'candidate',
        requiresPolicyReview:true,
        aiAdvisoryOnly:true,
        noAutomaticDefectClaim:true
      });
    }
  }

  const actionGroups=new Map();
  for(const page of pageRows){
    const persona=String(page.persona || 'unknown');
    const sourceRoute=routeKey(page.url);
    for(const transition of page.transitions || []){
      const key=`${sourceRoute}|${actionKey(transition.action)}`;
      if(!actionGroups.has(key)) actionGroups.set(key,[]);
      actionGroups.get(key).push({
        persona,
        route:sourceRoute,
        action:actionKey(transition.action),
        status:normalize(transition.status || 'unknown').toLowerCase(),
        beforeState:semanticState(transition.before),
        afterState:semanticState(transition.after),
        afterOutcome:outcomeKey(transition.after),
        destination:routeKey(transition.after?.url || transition.from || sourceRoute)
      });
    }
  }

  for(const [key, rows] of actionGroups.entries()){
    const personas=[...new Set(rows.map(r=>r.persona))].sort();
    if(personas.length < 2) continue;
    const outcomes=new Set(rows.map(r=>r.afterOutcome));
    const statuses=new Set(rows.map(r=>r.status));
    if(outcomes.size < 2 && statuses.size < 2) continue;

    const [route, action]=key.split('|');
    candidates.push({
      id:`persona-collision:${hash(`cross-outcome|${key}|${[...outcomes].sort().join('||')}|${[...statuses].sort().join('||')}`)}`,
      type:'cross-persona-action-outcome-divergence',
      route,
      action,
      personas,
      observations:rows.map(r=>({
        persona:r.persona,
        status:r.status,
        beforeState:r.beforeState,
        afterState:r.afterState,
        destination:r.destination
      })).sort((a,b)=>a.persona.localeCompare(b.persona)||a.destination.localeCompare(b.destination)),
      classification:'candidate',
      requiresPolicyReview:true,
      aiAdvisoryOnly:true,
      noAutomaticDefectClaim:true
    });
  }

  return {
    schema:'witness-persona-collisions.v1',
    summary:{
      routesCompared:byRoute.size,
      actionSignaturesCompared:actionGroups.size,
      collisionCandidates:candidates.length,
      personasObserved:[...new Set([
        ...states.flatMap(s=>Array.isArray(s.personas)?s.personas:[s.persona]).filter(Boolean),
        ...pageRows.map(p=>p.persona).filter(Boolean)
      ])].sort().length
    },
    policy:{
      classification:'candidate-only',
      defectPromotion:'requires-explicit-contract-or-human-review',
      aiAdvisoryOnly:true
    },
    candidates
  };
}

export function collisionCandidatesToFindings(collisionSet){
  return (collisionSet?.candidates || []).map(candidate=>({
    code:'PERSONA-COLLISION-001',
    severity:'review',
    title:'Cross-persona behavior collision candidate',
    confidence:'observed',
    page:candidate.route,
    personas:candidate.personas,
    evidence:{collision:candidate},
    status:'candidate',
    requiresPolicyReview:true
  }));
}
