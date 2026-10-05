import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run=promisify(execFile);

function commandCandidates(cmd) {
  return cmd === 'npm' ? ['npm', 'npm.cmd'] : [cmd];
}

async function commandExists(cmd,args=['--version'],execFileFn=run){
  for (const candidate of commandCandidates(cmd)) {
    try{
      const r=await execFileFn(candidate,args,{timeout:5000});
      return {
        available:true,
        command:candidate,
        version:(r.stdout||r.stderr||'').trim().split('\n')[0].slice(0,240)
      };
    }catch{}
  }
  return {available:false,command:null};
}

async function checkWorkspaceWritable(workspacePath) {
  try {
    const resolved = path.resolve(workspacePath || process.cwd());
    const probe = path.join(resolved, '.witness-doctor-' + process.pid + '-' + Date.now() + '.tmp');
    await fs.writeFile(probe, 'ok', {flag:'wx'});
    await fs.rm(probe, {force:true});
    return true;
  } catch {
    return false;
  }
}

export async function doctor({workspacePath = process.cwd(), execFileFn = run} = {}){
  const nodeMajor=Number(process.versions.node.split('.')[0]);
  let playwright=null;
  try{playwright=await import('playwright');}catch{}
  let playwrightBrowser={browserReady:false,executablePath:null};
  if(playwright){
    try {
      const { playwrightBrowserStatus } = await import('./browser-setup.js');
      playwrightBrowser=await playwrightBrowserStatus(playwright);
    } catch {}
  }
  let chromiumPath=null;
  try{
    const {systemChromiumAvailable}=await import('./browser-native.js');
    chromiumPath=await systemChromiumAvailable();
  }catch{
    chromiumPath={available:false};
  }
  const git=await commandExists('git',['--version'],execFileFn);
  const npm=await commandExists('npm',['--version'],execFileFn);
  return {
    product:'WITNESS',
    schema:'witness-doctor.v1',
    node:{version:process.versions.node,ok:nodeMajor>=20},
    npm,
    git,
    playwright:{
      installed:Boolean(playwright),
      version:playwright?.chromium?'detected':null,
      browserEngine:'Chromium via Playwright',
      browserReady:Boolean(playwrightBrowser.browserReady),
      executablePath:playwrightBrowser.executablePath||null
    },
    nativeChromium:{
      installed:Boolean(chromiumPath?.available),
      path:chromiumPath?.path||null,
      browserEngine:'Chromium via CDP fallback'
    },
    selectedBrowserRuntime:playwrightBrowser.browserReady?'playwright':chromiumPath?.available?'native-cdp':'unavailable',
    setup:{command:'witness setup',automaticOnNpmInstall:true,optOutEnv:'WITNESS_SKIP_BROWSER_SETUP=1'},
    workspacePath:path.resolve(workspacePath || process.cwd()),
    workspaceWritable:await checkWorkspaceWritable(workspacePath),
    safety:{deepScanRequiresAuthorization:true,destructiveActionsBlocked:true,credentialsUploaded:false,controlPlaneLoopbackOnly:true}
  };
}
