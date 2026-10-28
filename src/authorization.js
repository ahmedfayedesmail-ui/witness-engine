import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { loadInstallIdentity } from './install-identity.js';
import { PRODUCTION_TARGET_GRANT_PUBLIC_KEYS } from './trust-roots.js';

const GRANT_SCHEMA = 'witness-authorization.v2';
const LEGACY_GRANT_SCHEMA = 'witness-authorization.v1';
const DEFAULT_TTL_HOURS = 24;
export const MAX_GRANT_TTL_HOURS = 168;
export const GRANT_SCOPES = Object.freeze(['read','safe-exploration','reproduction']);
const GRANT_CLOCK_SKEW_MS = 120_000;
const BLOCKED_PRIVATE_V4 = [
  [/^127\./, 'loopback'],
  [/^10\./, 'private'],
  [/^192\.168\./, 'private'],
  [/^169\.254\./, 'link-local'],
  [/^172\.(1[6-9]|2\d|3[0-1])\./, 'private'],
  [/^0\./, 'unspecified'],
  // 100.64.0.0/10 carrier-grade NAT, also used for cloud metadata (100.100.100.200).
  [/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, 'shared-address-space'],
  [/^192\.0\.0\./, 'special-purpose'],
  [/^198\.1[89]\./, 'benchmarking'],
  [/^(22[4-9]|23\d)\./, 'multicast'],
  [/^(24\d|25[0-5])\./, 'reserved']
];

// Expands any valid IPv6 literal (including an embedded dotted IPv4 tail) to 8 numbers.
function ipv6Groups(address){
  let text=address.toLowerCase().split('%')[0];
  const v4=/(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if(v4){const [a,b,c,d]=v4[1].split('.').map(Number);text=text.slice(0,-v4[1].length)+((a<<8)|b).toString(16)+':'+((c<<8)|d).toString(16);}
  const [head,tail]=text.includes('::')?text.split('::'):[text,null];
  const left=head?head.split(':'):[];
  const right=tail===null?[]:(tail?tail.split(':'):[]);
  const fill=tail===null?[]:new Array(8-left.length-right.length).fill('0');
  return [...left,...fill,...right].map(group=>parseInt(group,16));
}

function v4FromGroups(high,low){return [high>>8,high&255,low>>8,low&255].join('.');}
function bareHost(hostname){return String(hostname||'').replace(/^\[(.*)\]$/,'$1');}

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
  const host=bareHost(address);
  const ipVersion=net.isIP(host);
  if(ipVersion===4){
    if(host==='255.255.255.255') return 'broadcast';
    return BLOCKED_PRIVATE_V4.find(([re])=>re.test(host))?.[1] || null;
  }
  if(ipVersion===6){
    const g=ipv6Groups(host);
    if(g.every(x=>x===0)) return 'unspecified';
    if(g.slice(0,7).every(x=>x===0) && g[7]===1) return 'private';
    // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d) and NAT64 (64:ff9b::a.b.c.d)
    // forms reach the embedded IPv4 address, so they inherit its classification.
    const mapped=g.slice(0,5).every(x=>x===0) && g[5]===0xffff;
    const compatible=g.slice(0,6).every(x=>x===0);
    const nat64=g[0]===0x64 && g[1]===0xff9b && g.slice(2,6).every(x=>x===0);
    if(mapped||compatible||nat64) return isPrivateAddress(v4FromGroups(g[6],g[7]));
    if((g[0]&0xfe00)===0xfc00) return 'private';
    if((g[0]&0xffc0)===0xfe80) return 'link-local';
    if((g[0]&0xff00)===0xff00) return 'multicast';
  }
  return null;
}

export async function assertSafeNetworkTarget(url,{allowPrivate=false}={}){
  const target=normalizeTarget(url);
  const host=bareHost(target.hostname);
  const literalRisk=isPrivateAddress(host);
  if(literalRisk && !allowPrivate) throw new Error(`Target resolves to a restricted network address (${literalRisk}). Use an explicit local authorization for private/dev targets.`);
  if(net.isIP(host)) return target;
  let addresses=[];
  try { addresses=await dns.lookup(host,{all:true}); }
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

// Grant trust model (witness-authorization.v2):
// - local-repository grants are signed by this installation's key (install-identity.js).
//   They are operator-attested: they record that the operator authorized a local/private
//   target, and prove only that this installation issued them, never ownership.
// - domain-verified grants are signed by the WITNESS Authority after it verified the
//   HTTPS file or DNS TXT proof itself. They validate only against Authority keys
//   (PRODUCTION_TARGET_GRANT_PUBLIC_KEYS), never a key the grant carries.
// Development mode (WITNESS_UNLICENSED_DEV) does not relax any of this.
function grantError(code,message){const error=new Error(message);error.code=code;return error;}

export function grantSigningBytes(grant){
  const unsigned={...grant}; delete unsigned.signing;
  return Buffer.from(GRANT_SCHEMA+'\n'+canonical(unsigned));
}

function isLocalTargetHost(hostname){
  const host=bareHost(hostname);
  return ['localhost','127.0.0.1','::1'].includes(host) || host.endsWith('.test') || host.endsWith('.local') || Boolean(isPrivateAddress(host));
}

function checkedGrantRequest({ttlHours,scopes}){
  if(!Number.isFinite(ttlHours) || ttlHours<=0 || ttlHours>MAX_GRANT_TTL_HOURS) throw grantError('GRANT_TTL_INVALID',`Grant lifetime must be more than 0 and at most ${MAX_GRANT_TTL_HOURS} hours.`);
  const unique=[...new Set(scopes||[])];
  const extra=unique.filter(scope=>!GRANT_SCOPES.includes(scope));
  if(!unique.length || extra.length) throw grantError('GRANT_SCOPE_INVALID',`Grant scopes must be a non-empty subset of ${GRANT_SCOPES.join(', ')}.`);
  return unique;
}

// Verifies who signed the grant, using only keys WITNESS trusts for that issuer type.
function verifyGrantIssuer(grant,{trustedAuthorityKeys=PRODUCTION_TARGET_GRANT_PUBLIC_KEYS}={}){
  if(grant?.schema===LEGACY_GRANT_SCHEMA) throw grantError('GRANT_LEGACY_UNTRUSTED','This grant uses the self-signed witness-authorization.v1 format, which cannot show who issued it. Recreate it with `witness target authorize-local` or obtain an Authority-issued grant.');
  if(!grant || grant.schema!==GRANT_SCHEMA) throw grantError('GRANT_INVALID','Missing or invalid WITNESS authorization grant.');
  const {issuer,signing}=grant;
  if(!signing || signing.algorithm!=='Ed25519' || typeof signing.signature!=='string' || typeof signing.kid!=='string' || signing.kid!==issuer?.kid){
    throw grantError('GRANT_SIGNATURE_INVALID','Authorization grant has no valid signature.');
  }
  let publicKeyPem=null;
  if(issuer?.type==='local-installation'){
    const identity=loadInstallIdentity({create:false});
    if(!identity || identity.kid!==issuer.kid) throw grantError('GRANT_ISSUER_UNKNOWN','This local grant was not issued by this WITNESS installation.');
    publicKeyPem=identity.publicKeyPem;
  } else if(issuer?.type==='witness-authority'){
    if(!Object.hasOwn(trustedAuthorityKeys,issuer.kid)) throw grantError('GRANT_ISSUER_UNTRUSTED',`Grant key id "${issuer.kid}" is not a trusted WITNESS Authority grant key.`);
    publicKeyPem=trustedAuthorityKeys[issuer.kid];
  } else {
    throw grantError('GRANT_ISSUER_UNKNOWN','Authorization grant issuer is not recognized.');
  }
  let valid=false;
  try{valid=crypto.verify(null,grantSigningBytes(grant),crypto.createPublicKey(publicKeyPem),Buffer.from(signing.signature,'base64url'));}catch{valid=false;}
  if(!valid) throw grantError('GRANT_SIGNATURE_INVALID','Authorization grant signature verification failed.');
  return issuer;
}

export function verifyAuthorizationSignature(grant,options={}){
  verifyGrantIssuer(grant,options);
  return true;
}

export async function createLocalAuthorization({url,repo,ttlHours=DEFAULT_TTL_HOURS,scopes=['read','safe-exploration','reproduction']}={}){
  const target=normalizeTarget(url);
  // Any IP literal used to count as "local"; only private/loopback literals do now.
  if(!isLocalTargetHost(target.hostname)) throw new Error('Local-repository authorization is restricted to local/private development targets. Public sites need an Authority-issued grant.');
  const grantScopes=checkedGrantRequest({ttlHours,scopes});
  const resolvedRepo=repo?path.resolve(repo):null;
  if(!resolvedRepo) throw new Error('A local repository path is required for local authorization.');
  const stat=await fs.stat(resolvedRepo);
  if(!stat.isDirectory()) throw new Error('Local authorization requires a repository directory.');
  let gitRoot=null;
  try{const {execFile}=await import('node:child_process'); const {promisify}=await import('node:util'); const run=promisify(execFile); gitRoot=(await run('git',['rev-parse','--show-toplevel'],{cwd:resolvedRepo})).stdout.trim()||null;}catch{}
  if(!gitRoot) throw new Error('Local authorization requires a git repository.');
  const identity=loadInstallIdentity({create:true});
  const issuedAt=now();
  const grant={
    schema:GRANT_SCHEMA,
    version:2,
    authorizationType:'local-repository',
    assurance:'operator-attested',
    ownershipVerified:false,
    statement:'The operator of this WITNESS installation authorized scanning this local/private target. This does not verify ownership of any website or third-party system.',
    target,
    repo:{root:path.resolve(gitRoot)},
    scopes:grantScopes,
    issuedAt:issuedAt.toISOString(),
    expiresAt:new Date(issuedAt.getTime()+ttlHours*3600_000).toISOString(),
    proof:{type:'local-repository',gitRoot:path.resolve(gitRoot)},
    issuer:{type:'local-installation',kid:identity.kid},
    provenance:{tool:'witness',operation:'authorize-local'}
  };
  grant.fingerprint=sha256(canonical(grant));
  grant.signing={algorithm:'Ed25519',kid:identity.kid,signature:identity.sign(grantSigningBytes(grant))};
  return grant;
}

// Public-site grants are issued only by the WITNESS Authority after it checked the
// ownership proof itself (services/target-grant-authority). The CLI cannot self-issue one.
export async function issueRemoteAuthorization({url,verification,ttlHours=24,scopes=['read','safe-exploration','reproduction'],signer=null,provenance={}}={}){
  if(!signer || typeof signer.sign!=='function' || typeof signer.kid!=='string') {
    throw grantError('GRANT_AUTHORITY_REQUIRED','Public-site grants are issued only by the WITNESS Authority after it verifies ownership. Request one from the Authority; a local ownership check is not a grant.');
  }
  const target=normalizeTarget(url);
  if(target.protocol!=='https:' || isLocalTargetHost(target.hostname)) throw grantError('GRANT_TARGET_INVALID','Authority grants cover public HTTPS targets only; use a local-repository grant for local/private targets.');
  if(!verification || verification.origin!==target.origin) throw new Error('Verification proof does not match target origin.');
  const grantScopes=checkedGrantRequest({ttlHours,scopes});
  const issuedAt=now();
  const grant={
    schema:GRANT_SCHEMA,
    version:2,
    authorizationType:'domain-verified',
    assurance:'authority-verified',
    ownershipVerified:true,
    target,
    scopes:grantScopes,
    issuedAt:issuedAt.toISOString(),
    expiresAt:new Date(issuedAt.getTime()+ttlHours*3600_000).toISOString(),
    proof:verification,
    issuer:{type:'witness-authority',kid:signer.kid},
    provenance:{...provenance,tool:'witness-authority',operation:'issue-target-grant'}
  };
  grant.fingerprint=sha256(canonical(grant));
  grant.signing={algorithm:'Ed25519',kid:signer.kid,signature:await signer.sign(grantSigningBytes(grant))};
  return grant;
}

export async function readAuthorization(file){
  const raw=JSON.parse(await fs.readFile(file,'utf8'));
  return raw;
}

// Full grant check: trusted issuer and signature, issuer/target-type match, origin,
// validity window, and scopes. Returns the grant's provenance for audit records.
export function verifyAuthorizationGrant(grant,{url,requiredScopes=['read'],nowValue=new Date(),trustedAuthorityKeys=PRODUCTION_TARGET_GRANT_PUBLIC_KEYS}={}){
  const issuer=verifyGrantIssuer(grant,{trustedAuthorityKeys});
  if(issuer.type==='local-installation'){
    if(grant.authorizationType!=='local-repository' || grant.assurance!=='operator-attested' || grant.ownershipVerified!==false) throw grantError('GRANT_TYPE_MISMATCH','A local-installation grant must be an operator-attested local-repository grant.');
    if(!isLocalTargetHost(grant.target?.hostname)) throw grantError('GRANT_TARGET_INVALID','Operator-attested grants cover local/private targets only.');
  } else {
    if(grant.authorizationType!=='domain-verified' || grant.assurance!=='authority-verified' || grant.ownershipVerified!==true) throw grantError('GRANT_TYPE_MISMATCH','An Authority grant must be an authority-verified domain-verified grant.');
    if(grant.target?.protocol!=='https:' || isLocalTargetHost(grant.target?.hostname)) throw grantError('GRANT_TARGET_INVALID','Authority grants cover public HTTPS targets only.');
  }
  const target=normalizeTarget(url);
  if(grant.target?.origin!==target.origin) throw grantError('GRANT_ORIGIN_MISMATCH',`Authorization is scoped to ${grant.target?.origin}, not ${target.origin}.`);
  const issuedMs=Date.parse(grant.issuedAt), expiresMs=Date.parse(grant.expiresAt), nowMs=nowValue.getTime();
  if(!Number.isFinite(issuedMs) || !Number.isFinite(expiresMs) || expiresMs<=issuedMs) throw grantError('GRANT_WINDOW_INVALID','Authorization grant validity window is invalid.');
  if(issuedMs>nowMs+GRANT_CLOCK_SKEW_MS) throw grantError('GRANT_NOT_YET_VALID','Authorization grant is not valid yet.');
  if(expiresMs<=nowMs) throw grantError('GRANT_EXPIRED','WITNESS authorization grant has expired.');
  if(expiresMs-issuedMs>MAX_GRANT_TTL_HOURS*3600_000) throw grantError('GRANT_TTL_INVALID',`Authorization grant lifetime exceeds ${MAX_GRANT_TTL_HOURS} hours.`);
  const scopes=Array.isArray(grant.scopes)?grant.scopes:[];
  if(scopes.some(scope=>!GRANT_SCOPES.includes(scope))) throw grantError('GRANT_SCOPE_INVALID','Authorization grant contains an unsupported scope.');
  for(const scope of requiredScopes){if(!scopes.includes(scope)) throw grantError('GRANT_SCOPE_MISSING',`Authorization grant is missing scope: ${scope}.`);}
  return {valid:true,issuerType:issuer.type,issuerKid:issuer.kid,authorizationType:grant.authorizationType,assurance:grant.assurance,ownershipVerified:grant.ownershipVerified,fingerprint:grant.fingerprint||null};
}

export function validateAuthorization(grant,options={}){
  verifyAuthorizationGrant(grant,options);
  return true;
}

export async function writeAuthorization(file,grant){
  await fs.mkdir(path.dirname(path.resolve(file)),{recursive:true});
  await fs.writeFile(file,JSON.stringify(grant,null,2),{mode:0o600});
  return file;
}
