import fs from 'node:fs/promises';
import path from 'node:path';
import { sanitizeEvidencePayload } from './evidence-sanitizer.js';

function safeName(value){return String(sanitizeEvidencePayload('artifact.filename', String(value||'finding'))).replace(/[^a-z0-9._-]+/gi,'_').slice(0,100);}
function quote(v){return JSON.stringify(String(v||''));}

export async function saveScreenshot(page,output,label){
  const dir=path.join(output,'evidence'); await fs.mkdir(dir,{recursive:true});
  const file=path.join(dir,safeName(label)+'.png');
  try{
    const surface=await page.evaluate(()=>({
      url:location.href,
      title:document.title,
      text:document.body?.innerText||'',
      formFields:[...document.querySelectorAll('input,textarea,[contenteditable="true"]')].slice(0,200).map(el=>({
        formField:{
          tag:String(el.tagName||'').toLowerCase(),
          type:el.getAttribute?.('type')||'',
          name:el.getAttribute?.('name')||'',
          id:el.id||'',
          aria:el.getAttribute?.('aria-label')||'',
          value:String(el.value??el.innerText??'')
        }
      })),
      links:[...document.querySelectorAll('a[href]')].slice(0,500).map(el=>({
        link:{href:el.href||'',label:el.innerText||'',aria:el.getAttribute?.('aria-label')||''}
      }))
    }));
    const safeSurface=sanitizeEvidencePayload('screenshot.preflight',surface);
    if(JSON.stringify(surface)!==JSON.stringify(safeSurface)) return null;
    const mask=typeof page.locator==='function' ? [page.locator('input,textarea,[contenteditable="true"]')] : [];
    await page.screenshot({path:file,fullPage:true,mask});
    return path.relative(output,file).replaceAll(path.sep,'/');
  }catch{return null;}
}

export async function writeReplayScript(output,finding){
  const e=finding?.evidence||{}; const r=e.reproduction||finding?.reproduction||{}; const action=e.action||{};
  const fields=sanitizeEvidencePayload('replay.script',{
    url:r.startUrl||finding?.page||'',
    selector:r.selector||action.selector||null,
    label:r.action||action.text||action.aria||'',
    code:finding?.code||'finding',
    persona:finding?.persona||'unknown'
  });
  const url=fields.url||''; const selector=fields.selector||null; const label=fields.label||'';
  const dir=path.join(output,'replay'); await fs.mkdir(dir,{recursive:true});
  const file=path.join(dir,safeName(fields.code)+'-'+safeName(fields.persona)+'.mjs');
  const click=selector ? 'await page.locator('+quote(selector)+').first().click({ timeout: 5000 });' : (label ? 'await page.getByText('+quote(label)+', { exact: true }).first().click({ timeout: 5000 });' : '');
  const code=[
    "import { chromium } from 'playwright';",
    '',
    'const browser = await chromium.launch({ headless: false });',
    'const context = await browser.newContext();',
    'const page = await context.newPage();',
    'await page.goto('+quote(url)+", { waitUntil: 'domcontentloaded', timeout: 45000 });",
    'await page.waitForTimeout(500);',
    click,
    'await page.waitForTimeout(750);',
    'console.log(JSON.stringify({ url: page.url(), title: await page.title() }, null, 2));',
    'await browser.close();',
    ''
  ].join('\n');
  await fs.writeFile(file,code); return path.relative(output,file).replaceAll(path.sep,'/');
}

export function normalizeReproduction({url,persona,action,before,after,selector=null}){
  return {startUrl:url,persona,action,selector,before,after,replay:['Open the start URL',`Use persona: ${persona}`,selector?`Locate: ${selector}`:(action?`Find the control: ${action}`:'Repeat the observed navigation'),'Repeat the action and capture the same evidence','Compare the before/after state and network result']};
}
