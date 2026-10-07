import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';

const GRANT_SCHEMA = 'witness-authorization.v1';
const DEFAULT_TTL_HOURS = 24;
const BLOCKED_PRIVATE_V4 = [
  [/^127\./, 'loopback'],
  [/^10\./, 'private'],
  [/^192\.168\./, 'private'],
  [/^169\.254\./, 'link-local'],
  [/^172\.(1[6-9]|2\d|3[0-1])\./, 'private'],
  [/^0\./, 'unspecified']
];

function sha256(value){return crypto.createHash('sha256').update(value).digest('hex');}
function canonical(value){
  if(value===null||typeof value!=='object') return JSON.stringify(value);
  if(Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
}
function originOf(url){
  const u=new URL(url);
  if(!['http:','https:'].includes(u.protocol)) throw new Error('Target must use http or https.');
  return u.origin;
}
function hostOf(url){return new URL(url).hostname;}
function now(){return new Date();}
function ttlDate(hours){return new Date(now().getTime()+hours*3600_000);}

export function normalizeTarget(url){
  const origin=originOf(url);
  const u=new URL(origin);
  return {origin,protocol:u.protocol,hostname:u.hostname,port:u.port||null};
}

export function generateChallenge(url,{method='https-file',ttlHours=1}={}){
  const target=normalizeTarget(url);
  const token=crypto.randomBytes(24).toString('base64url');
  const expiresAt=ttlDate(ttlHours).toISOString();
  const tokenHash=sha256(token);
  const filename='.well-known/witness-verification.txt';
  const dnsName=`_witness-verification.${target.hostname}`;
  return {
    schema:'witness-authorization-challenge.v1',
    target,
    method,
    token,
    tokenHash,
    expiresAt,
    instructions: method==='dns-txt' ? {
      type:'dns-txt',
      name:dnsName,
      value:`witness-site=${token}`,
      removeAfterVerification:true
    } : {
      type:'https-file',
      path:`/${filename}`,
      value:`witness-site=${token}\n`,
      url:`${target.origin}/${filename}`,
      removeAfterVerification:true
    }
  };
}

export function isPrivateAddress(address){
  const ipVersion=net.isIP(address);
  if(ipVersion===4){return BLOCKED_PRIVATE_V4.find(([re])=>re.test(address))?.[1] || null;}
  if(ipVersion===6){
    const x=address.toLowerCase();
    if(x==='::1' || x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe80:')) return 'private';
    if(x==='::' || x.startsWith('::ffff:127.')) return 'unspecified';
  }
  return null;
}

export async function assertSafeNetworkTarget(url,{allowPrivate=false}={}){
  const target=normalizeTarget(url);
  const literalRisk=isPrivateAddress(target.hostname);
  if(literalRisk && !allowPrivate) throw new Error(`Target resolves to a restricted network address (${literalRisk}). Use an explicit local authorization for private/dev targets.`);
  if(net.isIP(target.hostname)) return target;
  let addresses=[];
  try { addresses=await dns.lookup(target.hostname,{all:true}); }
  catch(e){ throw new Error(`Target DNS lookup failed: ${e.message}`); }
  if(!allowPrivate){
    for(const item of addresses){const risk=isPrivateAddress(item.address); if(risk) throw new Error(`Target DNS resolves to a restricted network address (${risk}).`);}
  }
  return target;
}

async function fetchText(url,{timeoutMs=10_000}={}){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
    const response=await fetch(url,{redirect:'manual',signal:controller.signal,headers:{'user-agent':'WITNESS ownership verifier/0.5'}});
    if(!response.ok) throw new Error(`Verification endpoint returned HTTP ${response.status}.`);
    if(response.url && new URL(response.url).origin!==new URL(url).origin) throw new Error('Verification endpoint redirected to another origin.');
    return await response.text();
  } finally { clearTimeout(timer); }
}

export function validateChallenge(challenge,{url,token=null,nowValue=new Date()}={}){
  if(!challenge || challenge.schema!=='witness-authorization-challenge.v1') throw new Error('Invalid WITNESS verification challenge.');
  const target=normalizeTarget(url);
  if(challenge.target?.origin!==target.origin) throw new Error('Verification challenge does not match the target origin.');
  if(new Date(challenge.expiresAt).getTime()<=nowValue.getTime()) throw new Error('Verification challenge has expired.');
  const supplied=token || challenge.token;
  if(!supplied || sha256(supplied)!==challenge.tokenHash) throw new Error('Verification challenge token does not match.');
  return supplied;
}

export async function verifyTargetOwnership(url,{method='https-file',token=null,challenge=null,allowPrivate=false,timeoutMs=10_000}={}){
  if(challenge) token=validateChallenge(challenge,{url,token});
  if(!token) throw new Error('Verification token is required.');
  const target=await assertSafeNetworkTarget(url,{allowPrivate});
  if(method==='https-file' && target.protocol !== 'https:' && !allowPrivate) throw new Error('HTTPS-file ownership verification requires HTTPS for public targets.');
  const verifiedAt=now().toISOString();
  if(method==='https-file'){
    const verificationUrl=`${target.origin}/.well-known/witness-verification.txt`;
    const body=await fetchText(verificationUrl,{timeoutMs});
    if(!new RegExp(`(?:^|\\n)witness-site=${token}(?:\\n|$)`).test(body.trim()+"\n")) throw new Error('Verification token was not found at the required HTTPS file.');
    return {method,origin:target.origin,verifiedAt,tokenHash:sha256(token),proof:{type:'https-file',url:verificationUrl}};
  }
  if(method==='dns-txt'){
    const name=`_witness-verification.${target.hostname}`;
    const records=await dns.resolveTxt(name);
    const flat=records.map(parts=>parts.join(''));
    if(!flat.includes(`witness-site=${token}`)) throw new Error('Verification token was not found in the required DNS TXT record.');
    return {method,origin:target.origin,verifiedAt,tokenHash:sha256(token),proof:{type:'dns-txt',name}};
  }
  throw new Error(`Unsupported ownership verification method: ${method}`);
}

async function signGrant(grant){
  const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
  const signature=crypto.sign(null,Buffer.from(canonical(grant)),privateKey).toString('base64url');
  return {...grant,signing:{algorithm:'Ed25519',publicKey:publicKey.export({type:'spki',format:'pem'}),signature}};
}

export function verifyAuthorizationSignature(grant){
  if(!grant?.signing?.publicKey || !grant?.signing?.signature) throw new Error('Authorization grant has no valid signature.');
  const unsigned={...grant}; delete unsigned.signing;
  const key=crypto.createPublicKey(grant.signing.publicKey);
  return crypto.verify(null,Buffer.from(canonical(unsigned)),key,Buffer.from(grant.signing.signature,'base64url'));
}

export async function createLocalAuthorization({url,repo,ttlHours=DEFAULT_TTL_HOURS,scopes=['read','safe-exploration','reproduction']}={}){
  const target=normalizeTarget(url);
  const localHost = net.isIP(target.hostname) || ['localhost','127.0.0.1','::1'].includes(target.hostname) || target.hostname.endsWith('.test') || target.hostname.endsWith('.local');
  const localIp = isPrivateAddress(target.hostname);
  if(!localHost && !localIp) throw new Error('Local-repository authorization is restricted to local/private development targets. Use domain verification for public applications.');
  const resolvedRepo=repo?path.resolve(repo):null;
  if(!resolvedRepo) throw new Error('A local repository path is required for local authorization.');
  const stat=await fs.stat(resolvedRepo);
  if(!stat.isDirectory()) throw new Error('Local authorization requires a repository directory.');
  let gitRoot=null;
  try{const {execFile}=await import('node:child_process'); const {promisify}=await import('node:util'); const run=promisify(execFile); gitRoot=(await run('git',['rev-parse','--show-toplevel'],{cwd:resolvedRepo})).stdout.trim()||null;}catch{}
  if(!gitRoot) throw new Error('Local authorization requires a git repository.');
  const grant={
    schema:GRANT_SCHEMA,
    version:1,
    authorizationType:'local-repository',
    target,
    repo:{root:path.resolve(gitRoot)},
    scopes:[...new Set(scopes)],
    issuedAt:now().toISOString(),
    expiresAt:ttlDate(ttlHours).toISOString(),
    proof:{type:'local-repository',gitRoot:path.resolve(gitRoot)}
  };
  grant.fingerprint=sha256(canonical(grant));
  return signGrant(grant);
}

export async function issueRemoteAuthorization({url,verification,ttlHours=24,scopes=['read','safe-exploration','reproduction']}={}){
  const target=normalizeTarget(url);
  if(!verification || verification.origin!==target.origin) throw new Error('Verification proof does not match target origin.');
  const grant={
    schema:GRANT_SCHEMA,
    version:1,
    authorizationType:'domain-verified',
    target,
    scopes:[...new Set(scopes)],
    issuedAt:now().toISOString(),
    expiresAt:ttlDate(ttlHours).toISOString(),
    proof:verification
  };
  grant.fingerprint=sha256(canonical(grant));
  return signGrant(grant);
}

export async function readAuthorization(file){
  const raw=JSON.parse(await fs.readFile(file,'utf8'));
  return raw;
}

export function validateAuthorization(grant,{url,repo=null,requiredScopes=['read'],nowValue=new Date()}={}){
  if(!grant || grant.schema!==GRANT_SCHEMA) throw new Error('Missing or invalid WITNESS authorization grant.');
  if(!verifyAuthorizationSignature(grant)) throw new Error('Authorization grant signature verification failed.');
  const target=normalizeTarget(url);
  if(grant.target?.origin!==target.origin) throw new Error(`Authorization is scoped to ${grant.target?.origin}, not ${target.origin}.`);
  if(grant.authorizationType==='local-repository'){
    if(!grant.repo?.root) throw new Error('Local-repository authorization grant is missing its repository binding.');
    if(!repo) throw new Error('Local-repository authorization validation requires the repository path.');
    const expectedRoot=path.resolve(String(grant.repo.root));
    const suppliedRoot=path.resolve(String(repo));
    if(expectedRoot!==suppliedRoot) throw new Error(`Authorization is bound to repository ${expectedRoot}, not ${suppliedRoot}.`);
  }
  if(new Date(grant.expiresAt).getTime()<=nowValue.getTime()) throw new Error('WITNESS authorization grant has expired.');
  for(const scope of requiredScopes){if(!grant.scopes?.includes(scope)) throw new Error(`Authorization grant is missing scope: ${scope}.`);}
  return true;
}

export async function writeAuthorization(file,grant){
  await fs.mkdir(path.dirname(path.resolve(file)),{recursive:true});
  await fs.writeFile(file,JSON.stringify(grant,null,2),{mode:0o600});
  return file;
}
