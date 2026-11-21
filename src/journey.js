import { selectSafeActions, snapshotPage, collectActionInventory, settlePage } from './exploration.js';
import { prioritizeActions } from './planner.js';
import { normalizeCriticalWorkflows } from './regression-memory.js';
import { actionMatchesPreferred } from './planner.js';
import { observationTimestampNow } from './observation-metadata.js';

function keyOf(snapshot){ return `${snapshot?.url || ''}|${snapshot?.textHash || ''}`; }
function originOf(url, base){ try { return new URL(String(url), base).origin; } catch { return null; } }
// A link to an http(s) origin other than the authorized one is outside the scan grant.
function leavesOrigin(action, pageUrl, allowedOrigin){
  if(action?.tag !== 'a' || !action.href) return false;
  let target;
  try { target = new URL(action.href, pageUrl); } catch { return false; }
  return ['http:','https:'].includes(target.protocol) && target.origin !== allowedOrigin;
}
function safeError(e){ return String(e?.message || e || 'unknown error').slice(0,1200); }

/**
 * Bounded user-like journey exploration. Unlike a route crawler, this keeps the
 * same browser session while trying safe interactions, then performs a
 * re-entry probe for navigation actions. It never submits or executes
 * destructive actions.
 */
export async function exploreJourneys({ page, startUrl, persona, maxTransitions=8, evidenceAppend=async()=>{}, output=null, saveScreenshot=async()=>null, writeReplay=async()=>null, onStep=async()=>{}, workflowConfig=null, explorationScope='all', nextObservedSequence=null } = {}) {
  const journeys = [];
  const findings = [];
  const visitedStates = new Set();
  let currentUrl = startUrl;
  const allowedOrigin = originOf(startUrl);
  // Exploration memory: what an action from a route led to. An action that changed nothing, or led back to a
  // state already seen, is not tried again from that route; when nothing untried is left the journey stops.
  const outcomes = new Map();
  const actionKey = (url, a) => `${pathOf(url)}|${a.selector || a.href || ''}|${a.text || a.aria || ''}`;
  let stalled = null;

  for(let step=0; step<maxTransitions; step++){
    if(allowedOrigin && originOf(page.url()) !== allowedOrigin) break;
    const before = await snapshotPage(page);
    const beforeKey = keyOf(before);
    visitedStates.add(beforeKey);
    const inventory = await collectActionInventory(page);
    const preferredActions = preferredActionsForRoute(workflowConfig, persona, page.url());
    const candidates = selectSafeActions(inventory, 12);
    const offOrigin = allowedOrigin ? candidates.filter(a => leavesOrigin(a, page.url(), allowedOrigin)) : [];
    if(offOrigin.length){
      await evidenceAppend('journey.off-origin-skipped', { persona, from: page.url(), allowedOrigin, origins: [...new Set(offOrigin.map(a => originOf(a.href, page.url())))].slice(0, 20) });
    }
    let actions = prioritizeActions(candidates.filter(a => !offOrigin.includes(a)), {preferredActions});
    // scope 'workflow': only the controls the critical workflow names, never other "safe-looking" ones.
    if(explorationScope === 'workflow') actions = actions.filter(a => preferredActions.some(p => actionMatchesPreferred(a, p)));
    const untried = actions.filter(a => !['no-effect','repeat','failed'].includes(outcomes.get(actionKey(page.url(), a))));
    if(!untried.length){
      stalled = { persona, from: page.url(), reason: actions.length ? 'all-actions-tried' : (explorationScope === 'workflow' ? 'no-workflow-action' : 'no-safe-action'), step };
      await evidenceAppend('journey.stalled', stalled);
      break;
    }
    actions = untried;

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
      const landed = settledAfter || await snapshotPage(page);
      // A click or redirect that leaves the authorized origin is recorded without the foreign
      // page's content and never reaches onStep (business-truth reads, contracts, findings).
      if(allowedOrigin && originOf(landed?.url || page.url()) !== allowedOrigin){
        const blockedTransition = { persona, from: actionUrl, action, status: 'off-origin-blocked', error: `Navigation left the authorized origin ${allowedOrigin}.`, before: actionBefore, after: { url: originOf(landed?.url || page.url()) }, settlement, observedAt: observationTimestampNow(), ...(nextObservedSequence ? { observedSequence: nextObservedSequence(persona) } : {}) };
        journeys.push(blockedTransition);
        await evidenceAppend('journey.step', blockedTransition);
        try { await page.goto(actionUrl, { waitUntil:'domcontentloaded', timeout:15000 }); await page.waitForTimeout(150); } catch {}
        continue;
      }
      const after = landed;
      // Every attempt is remembered, including a click that failed or timed out while nothing changed.
      outcomes.set(actionKey(actionUrl, action), status !== 'observed' ? 'failed' : keyOf(after) === keyOf(actionBefore) ? 'no-effect' : (visitedStates.has(keyOf(after)) ? 'repeat' : 'novel'));
      const transition = { persona, from: actionUrl, action, status, error, before: actionBefore, after, settlement, observedAt: observationTimestampNow(), ...(nextObservedSequence ? { observedSequence: nextObservedSequence(persona) } : {}) };
      journeys.push(transition);
      await evidenceAppend('journey.step', transition);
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

        const reentry = { persona, origin: actionUrl, destination, action, status: reentryStatus, error: reentryError, after: reentryAfter, observedAt: observationTimestampNow(), ...(nextObservedSequence ? { observedSequence: nextObservedSequence(persona) } : {}) };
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

  return { journeys, findings, visitedStates:[...visitedStates], stalled };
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
