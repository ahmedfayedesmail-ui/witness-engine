import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PRODUCTION_LICENSE_PUBLIC_KEYS, PRODUCTION_TARGET_GRANT_PUBLIC_KEYS, isUnlicensedDevMode } from './trust-roots.js';
const run=promisify(execFile);

function commandCandidates(cmd) {
  if (cmd !== 'npm') return [cmd];
  const candidates = ['npm', 'npm.cmd'];
  if (process.platform === 'win32') {
    candidates.push(path.join(path.dirname(process.execPath), 'npm.cmd'));
  }
  return [...new Set(candidates)];
}

function commandInvocation(candidate,args) {
  if (process.platform === 'win32' && candidate.toLowerCase().endsWith('.cmd')) {
    const command = [candidate, ...args].map(value => {
      const text = String(value);
      return /\s/.test(text) ? '"' + text.replaceAll('"','""') + '"' : text;
    }).join(' ');
    return {
      executable: process.env.ComSpec || 'cmd.exe',
      args: ['/d','/s','/c', '"' + command.replaceAll('"','""') + '"'],
      options: {timeout:5000, windowsVerbatimArguments:true}
    };
  }
  return {
    executable: candidate,
    args,
    options: {timeout:5000}
  };
}

async function commandExists(cmd,args=['--version'],execFileFn=run){
  for (const candidate of commandCandidates(cmd)) {
    try{
      const invocation=commandInvocation(candidate,args);
      const r=await execFileFn(invocation.executable,invocation.args,invocation.options);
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
  const frictionSignals=[];
  if(!git.available) frictionSignals.push({code:'DOCTOR_GIT_UNAVAILABLE',category:'SETUP_PREREQUISITE',severity:'BLOCKING'});
  if(!npm.available) frictionSignals.push({code:'DOCTOR_NPM_UNAVAILABLE',category:'SETUP_PREREQUISITE',severity:'BLOCKING'});
  if(!playwrightBrowser.browserReady && !chromiumPath?.available) frictionSignals.push({code:'DOCTOR_BROWSER_UNAVAILABLE',category:'SETUP_CAPABILITY',severity:'BLOCKING'});
  const resolvedWorkspace=path.resolve(workspacePath || process.cwd());
  const workspaceWritable=await checkWorkspaceWritable(workspacePath);
  if(!workspaceWritable) frictionSignals.push({code:'DOCTOR_WORKSPACE_NOT_WRITABLE',category:'SETUP_ENVIRONMENT',severity:'BLOCKING'});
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
    // Production verification stays unconfirmed until authentic Authority keys are built in.
    trustRoots:{
      productionLicenseKeys:Object.keys(PRODUCTION_LICENSE_PUBLIC_KEYS).length,
      productionTargetGrantKeys:Object.keys(PRODUCTION_TARGET_GRANT_PUBLIC_KEYS).length,
      productionVerification:Object.keys(PRODUCTION_LICENSE_PUBLIC_KEYS).length?'configured':'unconfirmed',
      publicSiteGrants:Object.keys(PRODUCTION_TARGET_GRANT_PUBLIC_KEYS).length?'available':'unavailable',
      unlicensedDevMode:isUnlicensedDevMode()
    },
    selectedBrowserRuntime:playwrightBrowser.browserReady?'playwright':chromiumPath?.available?'native-cdp':'unavailable',
    setup:{
      command:'witness setup',
      automaticOnNpmInstall:true,
      optOutEnv:'WITNESS_SKIP_BROWSER_SETUP=1',
      frictionSignals,
      setupStatus:frictionSignals.length===0?'READY':'ATTENTION_REQUIRED'
    },
    workspacePath:resolvedWorkspace,
    workspaceWritable,
    safety:{deepScanRequiresAuthorization:true,destructiveActionsBlocked:true,credentialsUploaded:false,controlPlaneLoopbackOnly:true}
  };
}
