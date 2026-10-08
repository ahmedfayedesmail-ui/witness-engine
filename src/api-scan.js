import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {URL} from 'node:url';
import {createEvidenceStore} from './evidence.js';
import {normalizeRuntimeObservation} from './runtime-observation.js';
import {readAuthorization,validateAuthorization} from './authorization.js';
import {readLicenseFile,loadLicensePublicKeys,assertValidLicense,resolveRepositoryUrl} from './license.js';

export const API_SCAN_SCHEMA='witness-api-scan.v1';

const SAFE_METHODS=new Set(['GET','HEAD','OPTIONS']);

function sha256(value){
  return crypto.createHash('sha256').update(String(value),'utf8').digest('hex');
}

function resolveExample(parameter){
  if(parameter?.example !== undefined) return parameter.example;
  if(parameter?.examples && typeof parameter.examples === 'object'){
    const first=Object.values(parameter.examples).find(item=>item?.value!==undefined);
    if(first) return first.value;
  }
  if(parameter?.schema?.example !== undefined) return parameter.schema.example;
  return null;
}

function materializePathTemplate(rawPath, parameters=[]){
  const values=new Map();
  for(const parameter of parameters){
    if(parameter?.in==='path' && parameter?.name){
      const value=resolveExample(parameter);
      if(value===null) return {url:null,reason:'missing-path-example:'+parameter.name};
      values.set(parameter.name,String(value));
    }
  }
  const unresolved=rawPath.match(/\{([^}]+)\}/g);
  if(unresolved?.length){
    for(const token of unresolved){
      const name=token.slice(1,-1);
      if(!values.has(name)) return {url:null,reason:'missing-path-example:'+name};
    }
  }
  let pathname=rawPath;
  for(const [name,value] of values) pathname=pathname.replaceAll('{'+name+'}',encodeURIComponent(value));
  return {url:pathname,reason:null};
}

function expectedStatuses(operation){
  return Object.keys(operation?.responses||{}).filter(key=>/^\d{3}$/.test(key)).map(Number).sort((a,b)=>a-b);
}

function serverDefinitions(spec,pathItem,operation){
  if(Array.isArray(operation?.servers)) return operation.servers.length ? operation.servers : [{url:'/'}];
  if(Array.isArray(pathItem?.servers)) return pathItem.servers.length ? pathItem.servers : [{url:'/'}];
  if(Array.isArray(spec?.servers)) return spec.servers.length ? spec.servers : [{url:'/'}];
  return [{url:'/'}];
}

function expandServerUrl(server,baseUrl){
  if(!server || typeof server.url!=='string' || !server.url) return {url:null,reason:'invalid-openapi-server-url'};
  let value=server.url;
  const names=[...(value.match(/\{([^}]+)\}/g)||[])].map(token=>token.slice(1,-1));
  for(const name of names){
    const variable=server.variables?.[name];
    if(!variable || variable.default===undefined || variable.default===null) return {url:null,reason:'missing-server-variable-default:'+name};
    if(Array.isArray(variable.enum) && !variable.enum.map(String).includes(String(variable.default))){
      return {url:null,reason:'server-variable-default-not-allowed:'+name};
    }
    value=value.replaceAll('{'+name+'}',String(variable.default));
  }
  if(/\{[^}]+\}/.test(value)) return {url:null,reason:'unresolved-server-variable'};
  try{
    const resolved=new URL(value,baseUrl);
    if(!['http:','https:'].includes(resolved.protocol)) return {url:null,reason:'invalid-openapi-server-protocol'};
    if(resolved.username || resolved.password) return {url:null,reason:'openapi-server-credentials-not-allowed'};
    if(resolved.search || resolved.hash) return {url:null,reason:'openapi-server-query-or-fragment-not-allowed'};
    return {url:resolved.toString().replace(/\/$/,'')};
  }catch{
    return {url:null,reason:'invalid-openapi-server-url'};
  }
}

function appendOpenApiPath(serverUrl,rawPath){
  if(typeof rawPath!=='string' || !rawPath.startsWith('/') || rawPath.startsWith('//') || /[\\u0000-\\u001F\\u007F?#\\\\]/.test(rawPath)){
    return {url:null,reason:'invalid-openapi-path'};
  }
  for(const segment of rawPath.split('/')){
    try{
      const decoded=decodeURIComponent(segment);
      if(decoded==='.' || decoded==='..' || decoded.includes('\\\\')){
        return {url:null,reason:'invalid-openapi-path'};
      }
    }catch{
      return {url:null,reason:'invalid-openapi-path'};
    }
  }
  try{
    const server=new URL(serverUrl);
    const prefix=server.pathname.replace(/\/+$/,'');
    return {url:server.origin+prefix+rawPath,reason:null};
  }catch{
    return {url:null,reason:'invalid-openapi-server-url'};
  }
}

function pickServer(spec,pathItem,operation,baseUrl,{allowedOrigins=[]}={}){
  const base=new URL(String(baseUrl));
  const source=serverDefinitions(spec,pathItem,operation)[0];
  const expanded=expandServerUrl(source,String(base));
  if(!expanded.url) return {...expanded,serverSource:source};
  const serverOrigin=new URL(expanded.url).origin;
  const allowed=new Set([base.origin,...allowedOrigins.map(value => { try { return new URL(String(value)).origin; } catch { return null; } }).filter(Boolean)]);
  if(!allowed.has(serverOrigin)) return {url:expanded.url,blockedOrigin:serverOrigin,serverSource:source};
  return {url:expanded.url,blockedOrigin:null,serverSource:source};
}

export function buildApiPlan(spec,{baseUrl,allowedOrigins=[]}={}){
  if(!spec || typeof spec!=='object') throw new TypeError('OpenAPI document must be an object.');
  if(!/^3\.(0|1|2)(?:\.|$)/.test(String(spec.openapi||''))) throw new Error('Unsupported OpenAPI version.');
  const authorizedBase=new URL(String(baseUrl||''));
  const operations=[];
  const blocked=[];
  for(const [route,item] of Object.entries(spec.paths||{})){
    if(!item || typeof item!=='object') continue;
    const inherited=[...(item.parameters||[])];
    for(const [methodRaw,operation] of Object.entries(item)){
      const method=String(methodRaw).toUpperCase();
      if(!['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(method)) continue;
      const parameters=[...inherited,...(operation?.parameters||[])];
      const materialized=materializePathTemplate(route,parameters);
      const selected=pickServer(spec,item,operation,String(authorizedBase),{allowedOrigins});
      const appended=materialized.url && selected.url ? appendOpenApiPath(selected.url,materialized.url) : {url:null,reason:null};
      const target=appended.url;
      const entry={
        method,route,url:target,
        expectedStatuses:expectedStatuses(operation),
        operationId:operation?.operationId||null,
        description:operation?.summary||operation?.description||null,
        serverUrl:selected.url||null
      };
      if(!SAFE_METHODS.has(method)) blocked.push({...entry,reason:'unsafe-method-not-executed'});
      else if(selected.reason) blocked.push({...entry,reason:selected.reason});
      else if(selected.blockedOrigin) blocked.push({...entry,reason:'cross-origin-server-not-allowlisted',serverOrigin:selected.blockedOrigin});
      else if(!target) blocked.push({...entry,reason:materialized.reason||appended.reason||'unresolved-url'});
      else operations.push(entry);
    }
  }
  return {schema:'witness-api-plan.v1',baseUrl:String(authorizedBase),operations,blocked};
}

export async function scanApi({baseUrl,openApiFile,grantFile,licenseFile,licensePublicKeyFile,repoPath=process.cwd(),repoUrl=null,output='./runs/api-scan',timeoutMs=15000,allowedOrigins=[]}={}){
  if(!baseUrl||!openApiFile||!grantFile||!licenseFile) throw new Error('API scan requires baseUrl, openApiFile, grantFile and licenseFile.');
  const outputPath=path.resolve(output);
  await fs.mkdir(outputPath,{recursive:true});
  const spec=JSON.parse(await fs.readFile(path.resolve(openApiFile),'utf8'));
  const plan=buildApiPlan(spec,{baseUrl,allowedOrigins});
  const grant=await readAuthorization(grantFile);
  validateAuthorization(grant,{url:baseUrl,requiredScopes:['read']});
  const license=await readLicenseFile(licenseFile);
  const publicKeys=await loadLicensePublicKeys({filePath:licensePublicKeyFile,kid:license?.kid});
  const resolvedRepoUrl=repoUrl || await resolveRepositoryUrl(repoPath);
  assertValidLicense(license,{publicKeys,repoUrl:resolvedRepoUrl});

  const evidence=await createEvidenceStore(outputPath,{target:baseUrl,mode:'api-only',openApiFile:path.resolve(openApiFile)});
  await evidence.append('api.plan.created',{operations:plan.operations.map(({method,route,url,expectedStatuses,operationId})=>({method,route,url,expectedStatuses,operationId})),blocked:plan.blocked});

  const findings=[];
  for(const operation of plan.operations){
    const startedAt=new Date().toISOString();
    let response;
    let error=null;
    try{
      response=await fetch(operation.url,{method:operation.method,redirect:'manual',signal:AbortSignal.timeout(timeoutMs)});
    }catch(err){error=String(err?.message||err);}
    if(error){
      findings.push({code:'API-001',severity:'high',title:'API request failed',method:operation.method,url:operation.url,error});
      await evidence.append('api.request.observed',normalizeRuntimeObservation({source:'http',at:startedAt,request:{method:operation.method,url:operation.url},outcome:{status:'transport-error',error:true}}));
      continue;
    }

    const contentType=response.headers.get('content-type')||null;
    let rawBody=null;
    try{rawBody=await response.text();}catch{}
    const observed=normalizeRuntimeObservation({
      source:'http',
      at:startedAt,
      request:{method:operation.method,url:operation.url},
      response:{status:response.status,headers:Object.fromEntries(response.headers.entries()),body:rawBody,contentType}
    });
    await evidence.append('api.request.observed',observed);

    if(operation.expectedStatuses.length && !operation.expectedStatuses.includes(response.status)){
      findings.push({
        code:'API-002',
        severity:'high',
        title:'API response status violates declared OpenAPI contract',
        method:operation.method,
        route:operation.route,
        url:operation.url,
        actualStatus:response.status,
        expectedStatuses:operation.expectedStatuses
      });
      await evidence.append('finding.confirmed',findings.at(-1));
    }
  }

  const manifest=await evidence.finalize({schemaVersion:'api-only-v1',summary:{operationsExecuted:plan.operations.length,blockedOperations:plan.blocked.length,confirmedFindings:findings.length},limitations:['Read-only safe methods are executed. Unsafe methods are never executed.','Response bodies are hashed/redacted before evidence persistence.']});
  const result={
    schema:API_SCAN_SCHEMA,
    summary:{operationsExecuted:plan.operations.length,blockedOperations:plan.blocked.length,confirmedFindings:findings.length,failures:findings.length},
    plan,
    findings,
    evidence:{output:outputPath,manifest},
    authorization:{authorized:true,scopes:grant.scopes},
    license:{plan:license.payload?.plan,repoUrl:resolvedRepoUrl}
  };
  await fs.writeFile(path.join(outputPath,'result.json'),JSON.stringify(result,null,2)+'\n',{mode:0o600});
  return result;
}
