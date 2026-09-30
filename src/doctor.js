import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run=promisify(execFile);

async function commandExists(cmd,args=['--version']){try{const r=await run(cmd,args,{timeout:5000});return {available:true,version:(r.stdout||r.stderr||'').trim().split('\n')[0].slice(0,240)};}catch{return {available:false};}}
export async function doctor(){
  const nodeMajor=Number(process.versions.node.split('.')[0]);
  let playwright=null; try{playwright=await import('playwright');}catch{}
  let playwrightBrowser={browserReady:false,executablePath:null};
  if(playwright){ try { const { playwrightBrowserStatus } = await import('./browser-setup.js'); playwrightBrowser=await playwrightBrowserStatus(playwright); } catch {} }
  let chromiumPath=null; try{const {systemChromiumAvailable}=await import('./browser-native.js'); chromiumPath=await systemChromiumAvailable();}catch{chromiumPath={available:false};}
  const git=await commandExists('git');
  const npm=await commandExists('npm');
  return {
    product:'WITNESS',schema:'witness-doctor.v1',node:{version:process.versions.node,ok:nodeMajor>=20},
    npm,git,
    playwright:{installed:Boolean(playwright),version:playwright?.chromium?'detected':null,browserEngine:'Chromium via Playwright',browserReady:Boolean(playwrightBrowser.browserReady),executablePath:playwrightBrowser.executablePath||null},
    nativeChromium:{installed:Boolean(chromiumPath?.available),path:chromiumPath?.path||null,browserEngine:'Chromium via CDP fallback'},
    selectedBrowserRuntime:playwrightBrowser.browserReady?'playwright':chromiumPath?.available?'native-cdp':'unavailable',
    setup:{command:'witness setup',automaticOnNpmInstall:true,optOutEnv:'WITNESS_SKIP_BROWSER_SETUP=1'},
    workspaceWritable:await (async()=>{try{const f=`/tmp/witness-doctor-${Date.now()}`;await fs.writeFile(f,'ok');await fs.rm(f);return true;}catch{return false;}})(),
    safety:{deepScanRequiresAuthorization:true,destructiveActionsBlocked:true,credentialsUploaded:false,controlPlaneLoopbackOnly:true}
  };
}