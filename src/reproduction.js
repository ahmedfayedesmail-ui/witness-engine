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

export async function writeReplayScript(output,finding){
  const e=finding?.evidence||{}; const r=e.reproduction||finding?.reproduction||{}; const action=e.action||{};
  const url=r.startUrl||finding?.page||''; const selector=r.selector||action.selector||null; const label=r.action||action.text||action.aria||'';
  const dir=path.join(output,'replay'); await fs.mkdir(dir,{recursive:true});
  const file=path.join(dir,`${safeName(finding?.code||'finding')}-${safeName(finding?.persona||'unknown')}.mjs`);
  const click=selector ? `await page.locator(${quote(selector)}).first().click({ timeout: 5000 });` : (label ? `await page.getByText(${quote(label)}, { exact: true }).first().click({ timeout: 5000 });` : '');
  const code=`import { chromium } from 'playwright';\n\nconst browser = await chromium.launch({ headless: false });\nconst context = await browser.newContext();\nconst page = await context.newPage();\nawait page.goto(${quote(url)}, { waitUntil: 'domcontentloaded', timeout: 45000 });\nawait page.waitForTimeout(500);\n${click}\nawait page.waitForTimeout(750);\nconsole.log(JSON.stringify({ url: page.url(), title: await page.title() }, null, 2));\nawait browser.close();\n`;
  await fs.writeFile(file,redactSensitiveUrlText(code)); return path.relative(output,file).replaceAll(path.sep,'/');
}

export function normalizeReproduction({url,persona,action,before,after,selector=null}){
  return {startUrl:url,persona,action,selector,before,after,replay:['Open the start URL',`Use persona: ${persona}`,selector?`Locate: ${selector}`:(action?`Find the control: ${action}`:'Repeat the observed navigation'),'Repeat the action and capture the same evidence','Compare the before/after state and network result']};
}
