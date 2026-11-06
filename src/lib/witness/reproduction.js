import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { redactSensitiveUrlText } from './url-redaction.js';

function safeName(value){return String(value||'finding').replace(/[^a-z0-9._-]+/gi,'_').slice(0,100);}
function quote(v){return JSON.stringify(String(v||''));}

export async function saveScreenshot(page,output,label){
  const dir=path.join(output,'evidence'); await fs.mkdir(dir,{recursive:true});
  const file=path.join(dir,`${safeName(label)}.png`);
  try{await page.screenshot({path:file,fullPage:true}); return path.relative(output,file).replaceAll(path.sep,'/');}catch{return null;}
}

// What separates two findings with the same code, page and persona: the control, destination, re-entry status and business-truth check.
export function findingIdentityExtras(f){
  const e=f?.evidence||{};
  const action=e.action||f?.action||{};
  return [action.selector||action.href||action.text||'',e.destination||'',e.reentryStatus||'',e.checkId||''];
}

// Codes folded into a finding because they describe the same occurrence (CONTRADICTION-001 keeps TRUTH-001 and
// a no-success-on-network-error contract). Comparisons count them as present, so a run from before or after the
// merge does not report them as new or resolved.
export function findingAliasCodes(f){
  const e=f?.evidence||{};
  const codes=[...(Array.isArray(e.alsoMatched)?e.alsoMatched:[]),...(Array.isArray(e.alsoViolates)?e.alsoViolates.map(v=>v?.code):[])];
  return [...new Set(codes.filter(c=>typeof c==='string' && c && c!==f?.code))];
}

// One finding per code, page, persona, control and business-truth check; repeats of the same occurrence merge.
export function findingDedupeKey(f){
  return [f?.code||'unknown',f?.page||'',f?.persona||'',...findingIdentityExtras(f)].join('|');
}

export async function writeReplayScript(output,finding){
  const e=finding?.evidence||{}; const r=e.reproduction||finding?.reproduction||{}; const action=e.action||{};
  const url=r.startUrl||finding?.page||''; const selector=r.selector||action.selector||null; const label=r.action||action.text||action.aria||'';
  const dir=path.join(output,'replay'); await fs.mkdir(dir,{recursive:true});
  // Named per occurrence (the dedupe key, hashed so URLs never reach the file name): repeats share one file, distinct findings never overwrite each other.
  const occurrence=crypto.createHash('sha256').update(findingDedupeKey(finding)).digest('hex').slice(0,12);
  const file=path.join(dir,`${safeName(finding?.code||'finding')}-${safeName(finding?.persona||'unknown')}-${occurrence}.mjs`);
  // A business-truth finding read on page load is replayed by WITNESS itself: same check and policy, under the guard.
  if(finding?.code==='BUSINESS-TRUTH-001'&&e.checkId&&!selector&&!label){
    await fs.writeFile(file,redactSensitiveUrlText(businessTruthReplay({code:finding.code,checkId:e.checkId,persona:finding?.persona||null,page:url})));
    return path.relative(output,file).replaceAll(path.sep,'/');
  }
  const meta={code:finding?.code||null,persona:finding?.persona||null,checkId:e.checkId||null,selector,action:label||null,steps:Array.isArray(r.replay)?r.replay:[]};
  const click=selector ? `await page.locator(${quote(selector)}).first().click({ timeout: 5000 });` : (label ? `await page.getByText(${quote(label)}, { exact: true }).first().click({ timeout: 5000 });` : '');
  const code=`import { chromium } from 'playwright';\n\nconst finding = ${JSON.stringify(meta, null, 2)};\n\nconst browser = await chromium.launch({ headless: false });\nconst context = await browser.newContext();\nconst page = await context.newPage();\nawait page.goto(${quote(url)}, { waitUntil: 'domcontentloaded', timeout: 45000 });\nawait page.waitForTimeout(500);\n${click}\nawait page.waitForTimeout(750);\nconsole.log(JSON.stringify({ url: page.url(), title: await page.title() }, null, 2));\nawait browser.close();\n`;
  await fs.writeFile(file,redactSensitiveUrlText(code)); return path.relative(output,file).replaceAll(path.sep,'/');
}

function businessTruthReplay(meta){
  return `// Re-runs business-truth check ${meta.checkId} for this finding with \`witness replay\`: the check and the safe-mode
// policy are read from this bundle's verified evidence chain, the target is opened again under the write guard, and
// the new observation is compared with the original. Pass the target grant and licence as for a scan, e.g.
//   node <this file> --grant grant.json --local --license license.json --license-public-key license.pem
// Set WITNESS_BIN to bin/witness.js of the WITNESS install to use. Exit codes: 0 reproduced, 20 not reproduced,
// 21 undecided, 11 invalid bundle, 22 refused. A persona scanned with a saved session needs one again: --profile <storageState.json>.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const finding = ${JSON.stringify(meta, null, 2)};
const bundle = fileURLToPath(new URL('..', import.meta.url));
const args = ['replay', '--bundle', bundle, '--check', finding.checkId, '--persona', finding.persona, '--page', finding.page, ...process.argv.slice(2)];
let bin = process.env.WITNESS_BIN;
if (!bin) { try { bin = createRequire(path.join(process.cwd(), 'index.js')).resolve('@witness-engine/cli/bin/witness.js'); } catch {} }
if (!bin) { console.error('WITNESS was not found. Set WITNESS_BIN, or run: witness ' + args.map(a => JSON.stringify(a)).join(' ')); process.exit(2); }
const run = spawnSync(process.execPath, [bin, ...args], { stdio: 'inherit' });
process.exit(run.status ?? 2);
`;
}

export function normalizeReproduction({url,persona,action,before,after,selector=null}){
  return {startUrl:url,persona,action,selector,before,after,replay:['Open the start URL',`Use persona: ${persona}`,selector?`Locate: ${selector}`:(action?`Find the control: ${action}`:'Repeat the observed navigation'),'Repeat the action and capture the same evidence','Compare the before/after state and network result']};
}
