function add(plan, persona, objective, reason, safety='safe') {
  plan.push({ id:`${persona}:${plan.length+1}`, persona, objective, reason, safety });
}

export function buildPersonaSimulationPlan({ repository=null, changeImpact=null, stateModel=null }={}) {
  const plan = [];
  const surfaces = new Set(Object.keys(changeImpact?.affectedSurfaces || {}));
  const roles = new Set(repository?.roles || []);
  const states = new Set(repository?.states || []);
  const include = (persona) => !roles.size || persona === 'guest' || persona === 'mobile' || persona === 'rtl' || roles.has(persona) || (persona === 'seller' && roles.has('vendor'));

  if (include('guest')) add(plan,'guest','Enter the public surface, navigate through high-value links, and observe whether the app exposes an unexpected authenticated or error state.','baseline public behavior');
  if (include('customer')) {
    add(plan,'customer','Open account and commerce paths, return to a prior page, and repeat the same safe action.','re-entry and session-state consistency');
    add(plan,'customer','Check empty/error/success states around commerce actions without placing an order.','business-truth consistency', 'safe');
  }
  if (include('seller')) add(plan,'seller','Traverse seller-facing routes and verify that returning to a previous screen preserves the expected controls.','role-surface and re-entry consistency');
  if (include('admin')) add(plan,'admin','Traverse administrative navigation and verify that role-gated pages do not degrade after back/forward or re-entry.','authorization and state consistency');
  if (include('owner')) add(plan,'owner','Observe owner-only routes and verify that restricted actions remain blocked by policy during autonomous exploration.','governance boundary');
  if (include('unauthorized')) add(plan,'unauthorized','Attempt direct navigation to role-specific routes using an unauthenticated session and record allow/deny behavior.','authorization boundary');
  add(plan,'mobile','Repeat public and safe navigation at a narrow viewport and record overflow or hidden-interaction defects.','responsive usability');
  add(plan,'rtl','Repeat high-value navigation with RTL locale and record layout, wording, and state inconsistencies.','localization/RTL quality');

  if (surfaces.has('auth') || surfaces.has('role-surface')) {
    for (const p of ['customer','seller','admin','owner','unauthorized']) add(plan,p,'Cross the role boundary using only explicitly supplied sessions or unauthenticated access, and prove the resulting allow/deny state.','changed authorization surface');
  }
  if (surfaces.has('commerce') || surfaces.has('inventory')) {
    for (const p of ['customer','seller']) add(plan,p,'Exercise empty, boundary, retry, and re-entry paths around commerce/inventory without executing purchase, payment, refund, or destructive actions.','changed commerce/inventory surface');
  }
  if (surfaces.has('localization')) {
    for (const p of ['mobile','rtl']) add(plan,p,'Repeat the affected flow with the locale and viewport combination most likely to expose translation or layout divergence.','changed localization surface');
  }

  const knownRoutes = new Set((stateModel?.states || []).map(s => s.route));
  return {
    schema:'witness-persona-simulation.v1',
    plan: plan.slice(0, 80),
    summary:{objectives:Math.min(plan.length,80),personas:[...new Set(plan.map(p=>p.persona))],knownRoutes:knownRoutes.size},
    aiStatus:'deterministic-planner',
    aiExpansionHook:'provider-neutral interface reserved for optional local/cloud model planning; model output is advisory and cannot bypass safety policy'
  };
}
