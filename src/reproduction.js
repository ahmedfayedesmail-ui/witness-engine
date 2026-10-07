import fs from 'node:fs/promises';
import path from 'node:path';

function safeName(value){return String(value||'finding').replace(/[^a-z0-9._-]+/gi,'_').slice(0,100);}
function quote(v){return JSON.stringify(String(v||''));}

export async function saveScreenshot(page,output,label){
  const dir=path.join(output,'evidence'); await fs.mkdir(dir,{recursive:true});
  const file=path.join(dir,safeName(label)+'.png');
  try{await page.screenshot({path:file,fullPage:true}); return path.relative(output,file).replaceAll(path.sep,'/');}catch{return null;}
}

function replaySettlementSource(){
  return [
    'async function settleReplayPage(page, { maxWaitMs = 1500, intervalMs = 150, stableSamples = 2 } = {}) {',
    '  const started = Date.now();',
    '  const snapshot = async () => page.evaluate(() => {',
    '    const text = (document.body?.innerText || "").replace(/\\s+/g, " ").trim();',
    '    let hash = 0;',
    '    for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;',
    '    const interactiveCount = [...document.querySelectorAll("a[href],button,[role=\\\"button\\\"]")].filter(node => {',
    '      const rect = node.getBoundingClientRect();',
    '      const style = getComputedStyle(node);',
    '      return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden" && !node.hasAttribute("hidden");',
    '    }).length;',
    '    return {url:location.href,title:document.title,textHash:String(hash >>> 0),interactiveCount,forms:document.querySelectorAll("form").length};',
    '  });',
    '',
    '  let previous = await snapshot();',
    '  let stable = 1;',
    '  let attempts = 0;',
    '  while (Date.now() - started < maxWaitMs) {',
    '    await new Promise(resolve => setTimeout(resolve, intervalMs));',
    '    const current = await snapshot();',
    '    attempts += 1;',
    '    if (JSON.stringify(current) === JSON.stringify(previous)) stable += 1;',
    '    else stable = 1;',
    '    previous = current;',
    '    if (stable >= stableSamples) return {stable:true,attempts,stableSamples,intervalMs,elapsedMs:Date.now()-started};',
    '  }',
    '  return {stable:false,attempts,stableSamples,intervalMs,elapsedMs:Date.now()-started};',
    '}'
  ].join('\n');
}

export async function writeReplayScript(output,finding){
  const e=finding?.evidence||{}; const r=e.reproduction||finding?.reproduction||{}; const action=e.action||{};
  const url=r.startUrl||finding?.page||''; const selector=r.selector||action.selector||null; const label=r.action||action.text||action.aria||'';
  if(!url) throw new Error('Replay script requires an observed start URL.');
  if(action?.kind==='blocked-destructive') throw new Error('Replay script cannot execute destructive actions.');

  const dir=path.join(output,'replay'); await fs.mkdir(dir,{recursive:true});
  const file=path.join(dir,safeName(finding?.code||'finding')+'-'+safeName(finding?.persona||'unknown')+'.mjs');
  const click=selector ? 'await page.locator('+quote(selector)+').first().click({ timeout: 5000 });' : (label ? 'await page.getByText('+quote(label)+', { exact: true }).first().click({ timeout: 5000 });' : '');
  const actionBlock=click ? click+'\nconst actionSettlement = await settleReplayPage(page);\n' : '';
  const code=[
    "import { chromium } from 'playwright';",
    '',
    replaySettlementSource(),
    '',
    'const browser = await chromium.launch({ headless: false });',
    'const context = await browser.newContext();',
    'const page = await context.newPage();',
    'await page.goto('+quote(url)+', { waitUntil: \'domcontentloaded\', timeout: 45000 });',
    'const initialSettlement = await settleReplayPage(page);',
    actionBlock,
    'console.log(JSON.stringify({url: page.url(), title: await page.title(), initialSettlement, actionSettlement: '+(click ? 'actionSettlement' : 'null')+'}, null, 2));',
    'await browser.close();',
    ''
  ].join('\n');
  await fs.writeFile(file,code);
  return path.relative(output,file).replaceAll(path.sep,'/');
}

export function normalizeReproduction({url,persona,action,before,after,selector=null}){
  return {startUrl:url,persona,action,selector,before,after,replay:['Open the start URL','Use persona: '+persona,selector?'Locate: '+selector:(action?'Find the control: '+action:'Repeat the observed navigation'),'Wait for the observable page state to settle','Repeat the action and capture the same evidence','Compare the before/after state and network result']};
}
