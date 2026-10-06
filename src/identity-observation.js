import crypto from 'node:crypto';

export const IDENTITY_OBSERVATION_SCHEMA = 'witness-identity-observation.v1';

export const IDENTITY_PROTOCOLS = Object.freeze(['oidc','saml']);

const SECRET_KEYS = /(?:access[_-]?token|id[_-]?token|refresh[_-]?token|authorization|cookie|session|assertion|signature|private[_-]?key|client[_-]?secret|password)/i;
const IDENTITY_KEYS = /^(?:sub|user_id|uid|email|phone|name|given_name|family_name|preferred_username)$/i;

function sha256(value){
  return crypto.createHash('sha256').update(String(value),'utf8').digest('hex');
}

function safeIdentifier(value){
  return {redacted:true,classification:'identity-identifier',sha256:sha256(value)};
}

function sanitize(value,key=''){
  if(value === null || value === undefined) return value;
  if(SECRET_KEYS.test(key)) return {redacted:true,classification:'credential-or-assertion',sha256:sha256(typeof value==='string'?value:JSON.stringify(value))};
  if(IDENTITY_KEYS.test(key)) return safeIdentifier(value);
  if(Array.isArray(value)) return value.map(item=>sanitize(item,key));
  if(typeof value==='object'){
    const out={};
    for(const [childKey,childValue] of Object.entries(value)) out[childKey]=sanitize(childValue,childKey);
    return out;
  }
  return value;
}

export function normalizeIdentityObservation({protocol,issuer=null,audience=null,claims={},scopes=[],flow=null,rawMessage=null}={}){
  const p=String(protocol||'').toLowerCase();
  if(!IDENTITY_PROTOCOLS.includes(p)) throw new Error('Unsupported identity protocol: '+p);
  const observation={
    schema:IDENTITY_OBSERVATION_SCHEMA,
    protocol:p,
    issuer:issuer ? String(issuer) : null,
    audience:audience ? safeIdentifier(audience) : null,
    flow:flow ? String(flow) : null,
    scopes:[...new Set((Array.isArray(scopes)?scopes:[]).map(String))].sort(),
    claims:sanitize(claims),
    rawMessage: rawMessage === null || rawMessage === undefined
      ? {present:false}
      : {present:true,sha256:sha256(typeof rawMessage==='string'?rawMessage:JSON.stringify(rawMessage))}
  };
  return observation;
}
