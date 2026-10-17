import { selectSafeActions, snapshotPage, collectActionInventory, settlePage } from './exploration.js';
import { prioritizeActions } from './planner.js';
import { normalizeCriticalWorkflows } from './regression-memory.js';

function keyOf(snapshot){ return `${snapshot?.url || ''}|${snapshot?.textHash || ''}`; }
function safeError(e){ return String(e?.message || e || 'unknown error').slice(0,1200); }

export async function handleOverlayInterception(page) {
  console.log('handleOverlayInterception called');
  // Detect common overlay patterns that intercept pointer events
  // Based on evidence from OWASP Juice Shop v20.2.0: mat-sidenav overlays
  const overlaySelectors = [
    'mat-sidenav[mode="over"]:visible',
    '.cdk-overlay-backdrop:visible',
    '.mat-drawer-backdrop:visible'
  ];

  // Check for each overlay type with a short timeout to avoid delaying legitimate interactions
  for (const selector of overlaySelectors) {
    try {
      const overlay = await (await page.locator(selector)).first();
      if (await overlay.isVisible()) {
        // For mat-sidenav overlays, attempt to close them using their intended mechanism
        if (selector.includes('mat-sidenav')) {
          // Try to close via backdrop click or close button
          const backdrop = await (await page.locator('.mat-drawer-backdrop:visible')).first();
          if (await backdrop.isVisible()) {
            await backdrop.click({ timeout: 1000 }).catch(() => {}); // Ignore errors in backdrop click
            await page.waitForTimeout(100); // Brief wait for animation
          }

          // Also try to close via hamburger menu button if visible
          const hamburger = await (await page.locator('[aria-label="Open Sidenav"], [aria-label="Close Sidenav"]')).first();
          if (await hamburger.isVisible()) {
            await hamburger.click({ timeout: 1000 }).catch(() => {}); // Ignore errors
            await page.waitForTimeout(100); // Brief wait for animation
          }
        }

        // Wait briefly to see if overlay resolves (for transient states)
        try {
          await overlay.waitFor({ state: 'hidden', timeout: 2000 });
          return; // Overlay resolved, proceed with interaction
        } catch (waitError) {
          // If overlay persists, we'll let the interaction attempt fail naturally
          // to preserve diagnostic evidence of the blocking overlay
          return;
        }
      }
    } catch (selectorError) {
      // Selector failed or element not found, continue to next selector
      continue;
    }
  }
}

/**
 * Bounded user-like journey exploration. Unlike a route crawler, this keeps the
 * same browser session while trying safe interactions, then performs a
 * re-entry probe for navigation actions. It never submits or executes
 * destructive actions.
 */
export async function exploreJourneys({ page, startUrl, persona, maxTransitions=8, evidenceAppend=async()=>{}, output=null, saveScreenshot=async()=>null, writeReplay=async()=>null, onStep=async()=>{}, workflowConfig=null } = {}) {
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
    // Prioritize against the complete safe inventory before applying the attempt
    // limit, otherwise a configured workflow action can be truncated unseen.
    const safeActions = selectSafeActions(inventory, inventory.length);
    const actions = prioritizeActions(safeActions, {preferredActions}).slice(0, 12);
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

        // Handle potential overlay interception before clicking
        await handleOverlayInterception(page);

        await locator.click({ timeout: 5000 });
        const settled = await settlePage(page);
        settlement = settled.settlement;
        settledAfter = settled.snapshot;
      } catch(e){ status='click-failed'; error=safeError(e); }
      const after = settledAfter || await snapshotPage(page);
      const transition = { persona, from: actionUrl, action, status, error, before: actionBefore, after, settlement };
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
