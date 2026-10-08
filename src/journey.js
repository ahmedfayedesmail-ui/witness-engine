import { selectSafeActions, snapshotPage, collectActionInventory, settlePage } from './exploration.js';
import { prioritizeActions } from './planner.js';
import { normalizeCriticalWorkflows } from './regression-memory.js';

function keyOf(snapshot){ return `${snapshot?.url || ''}|${snapshot?.textHash || ''}`; }
function safeError(e){ return String(e?.message || e || 'unknown error').slice(0,1200); }

/**
 * Bounded user-like journey exploration. Unlike a route crawler, this keeps the
 * same browser session while trying safe interactions, then performs a
 * re-entry probe for navigation actions. It never submits or executes
 * destructive actions.
 */
export async function exploreJourneys({ page, startUrl, persona, maxTransitions=8, evidenceAppend=async()=>{}, output=null, saveScreenshot=async()=>null, writeReplay=async()=>null, onStep=async()=>{}, workflowConfig=null, allowedNavigationOrigins=[] } = {}) {
  const journeys = [];
  const findings = [];
  const visitedStates = new Set();
  let currentUrl = startUrl;

  for(let step=0; step<maxTransitions; step++){
    const before = await snapshotPage(page);
    const beforeKey = keyOf(before);
    visitedStates.add(beforeKey);
    const inventory = await collectActionInventory(page);
    const preferredActions = preferredActionsForRoute(workflowConfig, persona, page.url());
    const actions = prioritizeActions(selectSafeActions(inventory, 12, {baseUrl:page.url(), allowedOrigins:allowedNavigationOrigins}), {preferredActions});
    if(!actions.length) break;

    let progressed = false;
    for(const action of actions){
      const actionBefore = await snapshotPage(page);
      const actionUrl = page.url();
      let status = 'observed';
      let error = null;
      let settlement = null;
      let settledAfter = null;
      try {
        const locator = action.selector
          ? page.locator(action.selector + ':visible').first()
          : page.locator('a[href],button,[role="button"]').nth(action.locatorIndex);
        await locator.click({ timeout: 5000 });
        const settled = await settlePage(page);
        settlement = settled.settlement;
        settledAfter = settled.snapshot;
      } catch(e){ status='click-failed'; error=safeError(e); }
      const after = settledAfter || await snapshotPage(page);
      let navigationBoundary = null;
      try {
        const allowedOrigins = new Set([new URL(startUrl).origin, ...allowedNavigationOrigins]);
        const afterOrigin = new URL(after.url || actionUrl).origin;
        if (afterOrigin && !allowedOrigins.has(afterOrigin)) {
          navigationBoundary = {
            status:'cross-origin-navigation',
            origin:afterOrigin,
            allowedOrigins:[...allowedOrigins],
            destination:after.url
          };
          status='cross-origin-navigation-blocked';
          error='Safe exploration does not permit navigation outside the explicitly authorized origins.';
          try {
            await page.goBack({waitUntil:'domcontentloaded',timeout:15000});
            await settlePage(page);
          } catch {}
        }
      } catch {}

      const transition = { persona, from: actionUrl, action, status, error, before: actionBefore, after, settlement, navigationBoundary };
      journeys.push(transition);
      await evidenceAppend('journey.step', transition);
      if (navigationBoundary) await evidenceAppend('journey.navigation-boundary', navigationBoundary);
      await onStep({ transition, before: actionBefore, after, action, status, actionUrl });

      // Re-entry probe: navigate back to the exact pre-action route and repeat the
      // same safe action. This catches state/re-entry defects that one-shot crawlers miss.
      if(status === 'observed' && action.kind === 'link-navigation' && beforeUrlDifferent(actionUrl, after.url)){
        const destination = after.url;
        let reentryStatus = 'observed';
        let reentryError = null;
        let reentryAfter = null;
        try {
          await page.goBack({ waitUntil:'domcontentloaded', timeout: 15000 });
          await page.waitForTimeout(200);
          const origin = page.url();
          if(origin === actionUrl){
            const refreshedInventory = await collectActionInventory(page);
            const candidate = refreshedInventory.find(x => x.locatorIndex === action.locatorIndex) ||
              refreshedInventory.find(x => (x.href && action.href && x.href===action.href) || (x.text && action.text && x.text===action.text));
            if(!candidate){
              reentryStatus='target-missing';
              reentryError='Original safe navigation target was not found after returning to the origin.';
            } else {
              const candidateLocator = candidate.selector
                ? page.locator(candidate.selector + ':visible').first()
                : page.locator('a[href],button,[role="button"]').nth(candidate.locatorIndex);
              await candidateLocator.click({ timeout: 5000 });
              const reentrySettled = await settlePage(page);
              reentryAfter = reentrySettled.snapshot;
              if(reentryAfter.state === 'error' || reentryAfter.state === 'forbidden' || reentryAfter.state === 'not-found') reentryStatus='degraded';
            }
          } else {
            reentryStatus='origin-mismatch';
            reentryError=`Expected ${actionUrl} after back navigation, got ${origin}`;
          }
        } catch(e){ reentryStatus='reentry-failed'; reentryError=safeError(e); }

        const reentry = { persona, origin: actionUrl, destination, action, status: reentryStatus, error: reentryError, after: reentryAfter };
        journeys.push({ type:'reentry-probe', ...reentry });
        await evidenceAppend('journey.reentry', reentry);

        if(['target-missing','degraded','origin-mismatch','reentry-failed'].includes(reentryStatus)){
          const finding = {
            code:'JOURNEY-001',
            severity: reentryStatus==='degraded' ? 'high' : 'medium',
            title:'Safe navigation does not cleanly support user re-entry',
            page:actionUrl,
            persona,
            confidence:'confirmed',
            evidence:{ action, destination, reentryStatus, reentryError, origin:actionUrl, after:reentryAfter },
          };
          findings.push(finding);
          try {
            const screenshot = output ? await saveScreenshot(page, output, `${persona}-journey-001-${step+1}`) : null;
            if(screenshot) finding.evidence.screenshot = screenshot;
            const replay = output ? await writeReplay(output, finding) : null;
            if(replay) finding.evidence.replayScript = replay;
          } catch {}
          await evidenceAppend('finding.confirmed', finding);
        }
      }

      // Prefer one meaningful progression per step. This keeps the same browser
      // session and avoids clicking a large set of controls without state memory.
      if(status === 'observed'){
        currentUrl = after.url;
        const afterKey = keyOf(after);
        if(!visitedStates.has(afterKey) || after.url !== actionUrl){
          progressed = true;
          break;
        }
      }
      try { await page.goto(actionUrl, { waitUntil:'domcontentloaded', timeout:15000 }); await page.waitForTimeout(150); } catch {}
    }

    if(!progressed) break;
  }

  return { journeys, findings, visitedStates:[...visitedStates] };
}

function pathOf(url = '') {
  try {
    const parsed = new URL(String(url));
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    return String(url || '');
  }
}

function routeMatches(route, pattern, mode = 'exact') {
  if (mode === 'pattern') {
    try { return new RegExp(String(pattern), 'i').test(route); } catch { return false; }
  }
  return route === String(pattern || '');
}

export function preferredActionsForRoute(workflowConfig, persona, url) {
  if (!workflowConfig) return [];
  let workflows = [];
  try { workflows = normalizeCriticalWorkflows(workflowConfig); } catch { return []; }
  const route = pathOf(url);
  return workflows.flatMap(workflow => workflow.steps
    .filter(step => step.persona === persona && step.action && routeMatches(route, step.route, step.routeMode))
    .map(step => step.action));
}

function beforeUrlDifferent(a,b){ return String(a||'') !== String(b||''); }
