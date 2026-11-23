import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const CHROMIUM = process.env.WITNESS_CHROMIUM_PATH || '/usr/bin/chromium';

function sleep(ms){ return new Promise(resolve=>setTimeout(resolve,ms)); }

// HD-11: Chromium's own sandbox. On by default where it was verified to start (Windows). Elsewhere it stays
// off unless WITNESS_CHROMIUM_SANDBOX=1, because Linux containers, root users and kernels without
// unprivileged user namespaces cannot start it. WITNESS_CHROMIUM_SANDBOX=0 turns it off everywhere.
export function chromiumSandboxEnabled(env=process.env, platform=process.platform){
  if(env.WITNESS_CHROMIUM_SANDBOX==='1') return true;
  if(env.WITNESS_CHROMIUM_SANDBOX==='0') return false;
  return platform==='win32';
}
function safeError(e){ return String(e?.message || e || 'unknown error').slice(0,1200); }

async function freePort(){
  return await new Promise((resolve,reject)=>{
    const s=createServer();
    s.once('error',reject);
    s.listen(0,'127.0.0.1',()=>{const p=s.address().port; s.close(()=>resolve(p));});
  });
}

async function waitForJson(url, timeoutMs=10000){
  const start=Date.now();
  while(Date.now()-start<timeoutMs){
    try { const r=await fetch(url); if(r.ok) return await r.json(); } catch {}
    await sleep(100);
  }
  throw new Error(`Timed out waiting for Chromium endpoint: ${url}`);
}

class CDPConnection {
  constructor(url){ this.url=url; this.ws=null; this.nextId=0; this.pending=new Map(); this.handlers=new Map(); }
  async connect(){
    this.ws=new WebSocket(this.url);
    this.ws.onmessage=event=>{
      let msg; try{msg=JSON.parse(event.data);}catch{return;}
      if(msg.id && this.pending.has(msg.id)){ const {resolve,reject}=this.pending.get(msg.id); this.pending.delete(msg.id); if(msg.error) reject(new Error(msg.error.message||JSON.stringify(msg.error))); else resolve(msg.result); return; }
      const key=msg.sessionId ? `${msg.sessionId}:${msg.method}` : msg.method;
      for(const [pattern, set] of this.handlers){
        if(pattern===key || pattern===msg.method){ for(const fn of set){ try{fn(msg.params||{},msg);}catch{} } }
      }
    };
    await new Promise((resolve,reject)=>{this.ws.onopen=resolve;this.ws.onerror=e=>reject(new Error(`CDP WebSocket error: ${safeError(e)}`));});
  }
  on(method,fn,sessionId=null){ const key=sessionId?`${sessionId}:${method}`:method; if(!this.handlers.has(key)) this.handlers.set(key,new Set()); this.handlers.get(key).add(fn); return ()=>this.handlers.get(key)?.delete(fn); }
  call(method,params={},sessionId=null){
    const id=++this.nextId;
    return new Promise((resolve,reject)=>{
      this.pending.set(id,{resolve,reject});
      this.ws.send(JSON.stringify({id,method,params,sessionId:sessionId||undefined}));
    });
  }
  async close(){ try{this.ws?.close();}catch{} this.ws=null; }
}

// Chrome may send request bodies only as postDataEntries (base64 parts).
function postDataFromEntries(entries){
  if(!Array.isArray(entries)||!entries.length) return null;
  try{ return Buffer.concat(entries.map(e=>Buffer.from(e?.bytes||'','base64'))).toString('utf8'); }catch{ return null; }
}

function resourceTypeFromNetwork(v){
  if(['XHR','Fetch'].includes(v)) return v.toLowerCase();
  if(v==='Document') return 'document';
  return String(v||'other').toLowerCase();
}

class NativeLocator {
  constructor(page,selector,index=null,text=null){ this.page=page; this.selector=selector; this.index=index; this.text=text; }
  nth(index){ return new NativeLocator(this.page,this.selector,index,this.text); }
  first(){ return this.nth(0); }
  async evaluateAll(fn){ return this.page._evaluateLocatorAll(this.selector,fn); }
  async count(){ return await this.page._evaluate((selector,index)=>{const n=[...document.querySelectorAll(selector)];return index==null?n.length:(n[index]?1:0);},this.selector,this.index); }
  async click({timeout=5000}={}){
    const started=Date.now();
    while(Date.now()-started<timeout){
      try{
        const result=await this.page._evaluate((selector,index,text)=>{
          let nodes=[];
          try{nodes=[...document.querySelectorAll(selector)];}catch{}
          let el=Number.isInteger(index)?nodes[index]:nodes[0];
          if(!el && text){el=[...document.querySelectorAll('body *')].find(x=>(x.textContent||'').trim()===text);}
          if(!el) return {ok:false};
          el.scrollIntoView({block:'center',inline:'center'});
          el.click();
          return {ok:true};
        },this.selector,this.index,this.text);
        if(!result?.ok) throw new Error('Locator target not found');
        await this.page._waitForNavigationOrDelay(1200);
        return;
      }catch(e){
        if(Date.now()-started>=timeout) throw new Error(safeError(e));
        await sleep(100);
      }
    }
    throw new Error('click timeout');
  }
}

export class NativePage {
  constructor(connection, targetId, sessionId){
    this.connection=connection; this.targetId=targetId; this.sessionId=sessionId; this.listeners=new Map(); this.reqMap=new Map(); this.lastFrameId=null; this.currentUrl='about:blank';
    this._domReadyWaiters=[];
    for(const [method,fn] of [
      ['Page.domContentEventFired',()=>{for(const r of this._domReadyWaiters.splice(0))r();}],
      ['Page.frameNavigated',(p)=>{if(p.frame?.parentId==null && p.frame.url) this.currentUrl=p.frame.url;}],
      ['Runtime.consoleAPICalled',(p)=>this._emit('console',{type:()=>p.type==='error'?'error':'log',text:()=>p.args?.map(a=>a.value).join(' ')||p.type}),],
      ['Runtime.exceptionThrown',(p)=>this._emit('pageerror',new Error(p.exceptionDetails?.text||p.exceptionDetails?.exception?.description||'page exception'))],
      ['Network.requestWillBeSent',(p)=>{ if(p.type==='Preflight') return; const rt=resourceTypeFromNetwork(p.type); this.reqMap.set(p.requestId,{url:p.request.url,method:p.request.method,resourceType:rt}); if(['fetch','xhr','document'].includes(rt)) this._emit('request',{url:()=>p.request.url,method:()=>p.request.method,resourceType:()=>rt}); }],
      ['Network.responseReceived',(p)=>{ const q=this.reqMap.get(p.requestId)||{url:p.response.url,method:'GET',resourceType:resourceTypeFromNetwork(p.type)}; const response={url:()=>p.response.url,status:()=>p.response.status,request:()=>({url:()=>p.response.url,method:()=>q.method,resourceType:()=>q.resourceType})}; if(['fetch','xhr','document'].includes(q.resourceType)) this._emit('response',response); }],
      ['Network.loadingFailed',(p)=>{ const q=this.reqMap.get(p.requestId); if(q && ['fetch','xhr','document'].includes(q.resourceType)) this._emit('requestfailed',{url:()=>q.url,method:()=>q.method,resourceType:()=>q.resourceType,failure:()=>({errorText:p.errorText||(p.canceled?'canceled':'requestfailed')})}); }],
    ]){ this.connection.on(method,fn,this.sessionId); }
  }
  on(event,fn){ if(!this.listeners.has(event)) this.listeners.set(event,new Set()); this.listeners.get(event).add(fn); return this; }
  _emit(event,arg){ for(const fn of this.listeners.get(event)||[]){ try{fn(arg);}catch{} } }
  async _evaluate(expressionOrFn,...args){
    const expression=typeof expressionOrFn==='function' ? `(${expressionOrFn.toString()})(${args.map(a=>JSON.stringify(a)).join(',')})` : String(expressionOrFn);
    const r=await this.connection.call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,generatePreview:false},this.sessionId);
    if(r.exceptionDetails) throw new Error(r.exceptionDetails.text||r.exceptionDetails.exception?.description||'Runtime evaluation failed');
    return r.result?.value;
  }
  async _evaluateLocatorAll(selector,fn){
    const source=fn.toString();
    return this._evaluate((sel,fnSource)=>{ const fn=eval(`(${fnSource})`); return fn([...document.querySelectorAll(sel)]); },selector,source);
  }
  locator(selector){
    const match=String(selector).match(/^(.*)\s*>>\s*nth=(\d+)$/);
    return match ? new NativeLocator(this,match[1],Number(match[2])) : new NativeLocator(this,selector);
  }
  getByText(text,{exact=true}={}){ return new NativeLocator(this,'body *',null,String(text)); }
  async goto(url,{timeout=45000}={}){
    await this.connection.call('Page.navigate',{url},this.sessionId);
    await this._waitForNavigationOrDelay(Math.min(1000,Math.max(250,timeout/20)));
    return null;
  }
  async _waitForNavigationOrDelay(ms){ await Promise.race([new Promise(resolve=>this._domReadyWaiters.push(resolve)),sleep(ms)]); }
  async waitForTimeout(ms){ await sleep(ms); }
  async goBack({timeout=15000}={}){
    const h=await this.connection.call('Page.getNavigationHistory',{},this.sessionId);
    if((h.currentIndex||0)<=0) return;
    await this.connection.call('Page.navigateToHistoryEntry',{entryId:h.entries[h.currentIndex-1].id},this.sessionId);
    await this._waitForNavigationOrDelay(Math.min(1000,timeout));
  }
  url(){ return this.currentUrl; }
  async title(){ return this._evaluate('document.title'); }
  async evaluate(fn,arg){ return this._evaluate(fn,arg); }
  async screenshot({path:out,fullPage=false}={}){
    if(fullPage){
      await this._evaluate(()=>window.scrollTo(0,0));
      const metrics=await this.connection.call('Page.getLayoutMetrics',{},this.sessionId);
      const width=Math.ceil(metrics.cssContentSize?.width||1280); const height=Math.ceil(metrics.cssContentSize?.height||720);
      await this.connection.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false},this.sessionId);
    }
    const shot=await this.connection.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:Boolean(fullPage)},this.sessionId);
    await fs.writeFile(out,Buffer.from(shot.data,'base64'));
    return out;
  }
  async close(){ try{await this.connection.call('Target.closeTarget',{targetId:this.targetId});}catch{} }
}

class NativeContext {
  constructor(runtime,browserContextId,options={}){ this.runtime=runtime; this.browserContextId=browserContextId; this.options=options; this.pagesSet=new Set(); this.storageStateCache=null; }
  // Request interception for the write guard. Only the '**/*' pattern is supported.
  async route(pattern,handler){
    if(pattern!=='**/*') throw new Error('Native runtime route() supports only the **/* pattern.');
    await this.runtime.enableFetchGuard(handler);
  }
  async installRealmGuard(options){ await this.runtime.enableRealmGuard(options); }
  async _loadStorageState(){
    if(this.storageStateCache!==null) return this.storageStateCache;
    const raw=this.options.storageState;
    if(!raw){ this.storageStateCache={cookies:[],origins:[]}; return this.storageStateCache; }
    try{
      const text=typeof raw==='string' ? await fs.readFile(raw,'utf8') : JSON.stringify(raw);
      const parsed=JSON.parse(text);
      this.storageStateCache={cookies:Array.isArray(parsed?.cookies)?parsed.cookies:[],origins:Array.isArray(parsed?.origins)?parsed.origins:[]};
    }catch{ this.storageStateCache={cookies:[],origins:[]}; }
    return this.storageStateCache;
  }
  async newPage(){
    const target=await this.runtime.connection.call('Target.createTarget',{url:'about:blank',browserContextId:this.browserContextId});
    const page=await this.runtime.attachTarget(target.targetId);
    this.pagesSet.add(page);
    const viewport=this.options.viewport||{width:1280,height:720};
    await this.runtime.connection.call('Emulation.setDeviceMetricsOverride',{width:Number(viewport.width)||1280,height:Number(viewport.height)||720,deviceScaleFactor:1,mobile:false},page.sessionId);
    if(this.options.locale) { try{ await this.runtime.connection.call('Emulation.setLocaleOverride',{locale:String(this.options.locale)},page.sessionId); }catch{} }
    const storage=await this._loadStorageState();
    if(storage.cookies.length){
      try{
        const cookies=storage.cookies.map(c=>({name:c.name,value:c.value,domain:c.domain,path:c.path||'/',secure:Boolean(c.secure),httpOnly:Boolean(c.httpOnly),sameSite:c.sameSite,expires:c.expires})).filter(c=>c.name&&c.domain);
        await this.runtime.connection.call('Network.setCookies',{cookies},page.sessionId);
      }catch{}
    }
    if(storage.origins.length){
      const storageMap=Object.fromEntries(storage.origins.filter(o=>o?.origin).map(o=>[o.origin,Array.isArray(o.localStorage)?o.localStorage:[]]));
      const serialized=JSON.stringify(storageMap).replace(/</g,'\u003c');
      try{
        await this.runtime.connection.call('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{const m=${serialized}; const rows=m[location.origin]||[]; try{for(const x of rows){if(x?.name!=null)localStorage.setItem(String(x.name),String(x.value??''));}}catch{}})();`},page.sessionId);
      }catch{}
    }
    return page;
  }
  async storageState({path:out}={}){
    const cookies=await this.runtime.connection.call('Storage.getCookies',{},null).catch(()=>({cookies:[]}));
    const state={cookies:cookies.cookies||[],origins:[]};
    if(out){await fs.writeFile(out,JSON.stringify(state,null,2),{mode:0o600});}
    return state;
  }
  async close(){ for(const p of this.pagesSet) await p.close(); this.pagesSet.clear(); try{await this.runtime.connection.call('Target.disposeBrowserContext',{browserContextId:this.browserContextId});}catch{} }
}

export class NativeChromiumRuntime {
  constructor({executablePath=CHROMIUM,headless=true,sandbox=chromiumSandboxEnabled()}={}){ this.executablePath=executablePath; this.headless=headless; this.sandbox=sandbox; this.connection=null; this.proc=null; this.profileDir=null; this.port=null; this.browserWs=null; }
  async launch(){
    this.port=await freePort();
    this.profileDir=await fs.mkdtemp(path.join(os.tmpdir(),'witness-chromium-'));
    const args=[this.executablePath,...(this.sandbox?[]:['--no-sandbox']),'--disable-gpu',`--remote-debugging-port=${this.port}`,`--user-data-dir=${this.profileDir}`,'--disable-dev-shm-usage','--disable-background-networking','--disable-sync','--no-proxy-server','about:blank'];
    if(process.env.WITNESS_ALLOW_INSECURE_LOCAL_TLS==='1') args.splice(-1,0,'--ignore-certificate-errors','--allow-insecure-localhost');
    if(this.headless) args.splice(1,0,'--headless=new');
    this.proc=spawn(args[0],args.slice(1),{stdio:['ignore','ignore','ignore']});
    const version=await waitForJson(`http://127.0.0.1:${this.port}/json/version`);
    this.browserWs=version.webSocketDebuggerUrl;
    this.connection=new CDPConnection(this.browserWs); await this.connection.connect();
    return this;
  }
  async newContext(options={}){
    const r=await this.connection.call('Target.createBrowserContext',{disposeOnDetach:false});
    return new NativeContext(this,r.browserContextId,options);
  }
  // Fetch interception on the browser session pauses requests from every target: pages,
  // cross-site iframes, popups and workers. Each redirect hop is paused again. One guard per
  // browser (the scanner launches one browser per persona).
  async enableFetchGuard(handler){
    if(this.fetchGuard) throw new Error('A write guard is already installed on this browser.');
    this.fetchGuard=handler;
    const connection=this.connection;
    connection.on('Fetch.requestPaused',(p,msg)=>{
      if(msg?.sessionId) return;
      const headers=Object.fromEntries(Object.entries(p.request.headers||{}).map(([k,v])=>[k.toLowerCase(),v]));
      const entries=postDataFromEntries(p.request.postDataEntries);
      const postData=p.request.postData ?? entries;
      const request={method:()=>p.request.method,url:()=>p.request.url,postData:()=>postData,hasPostData:()=>Boolean(p.request.hasPostData||postData!==null),headers:()=>headers,resourceType:()=>resourceTypeFromNetwork(p.resourceType)};
      const route={request:()=>request,continue:()=>connection.call('Fetch.continueRequest',{requestId:p.requestId}),abort:()=>connection.call('Fetch.failRequest',{requestId:p.requestId,errorReason:'BlockedByClient'})};
      Promise.resolve().then(()=>handler(route)).catch(()=>route.abort().catch(()=>{}));
    });
    await connection.call('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
  }
  // Every new target is attached paused (waitForDebuggerOnStart), gets the realm guard and its
  // own auto-attach, and only then runs. Page.enable must come first or the document script
  // is not applied to cross-site iframes.
  async enableRealmGuard({binding,pageSource,workerSource,onReport}){
    if(this.realmGuard) throw new Error('A realm guard is already installed on this browser.');
    this.realmGuard=true;
    const connection=this.connection;
    const guarded=new Set(['page','iframe','worker','shared_worker','service_worker']);
    const setup=async(sessionId,type)=>{
      const step=(method,params={})=>connection.call(method,params,sessionId).catch(()=>{});
      if(guarded.has(type)){
        await step('Runtime.addBinding',{name:binding});
        if(type==='page'||type==='iframe'){
          await step('Page.enable');
          await step('Page.addScriptToEvaluateOnNewDocument',{source:pageSource});
          await step('Runtime.evaluate',{expression:pageSource});
        } else {
          await step('Runtime.evaluate',{expression:workerSource});
        }
        await step('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:true,flatten:true});
      }
      await step('Runtime.runIfWaitingForDebugger');
    };
    connection.on('Target.attachedToTarget',(p)=>{ setup(p.sessionId,p.targetInfo?.type).catch(()=>{}); });
    connection.on('Runtime.bindingCalled',(p)=>{ if(p.name===binding) onReport(p.payload); });
    await connection.call('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:true,flatten:true});
  }
  async attachTarget(targetId){
    const a=await this.connection.call('Target.attachToTarget',{targetId,flatten:true});
    await this.connection.call('Page.enable',{},a.sessionId);
    await this.connection.call('Runtime.enable',{},a.sessionId);
    await this.connection.call('Network.enable',{},a.sessionId);
    return new NativePage(this.connection,targetId,a.sessionId);
  }
  async close(){
    try{await this.connection?.call('Browser.close');}catch{}
    try{await this.connection?.close();}catch{}
    if(this.proc){try{this.proc.kill('SIGTERM');}catch{} this.proc=null;}
    if(this.profileDir){try{await fs.rm(this.profileDir,{recursive:true,force:true});}catch{} this.profileDir=null;}
  }
}

export async function systemChromiumAvailable(){
  try{ await fs.access(CHROMIUM); return {available:true,path:CHROMIUM}; }catch{return {available:false,path:CHROMIUM};}
}
