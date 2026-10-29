const DEFAULT_BLOCKED = ['payment','purchase','buy','checkout','place order','submit order','delete','remove','destroy','refund','approve','reject','publish','cancel','transfer','withdraw','charge','subscribe','upgrade','downgrade','change password','reset password','logout','sign out'];

export function defaultSafetyPolicy(){
  return {
    schema:'witness-safety-policy.v1',
    mode:'staging-first',
    authorizationRequired:true,
    publicDiscovery:'separate-and-read-only',
    grantTtlHours:24,
    destructiveActions:'blocked',
    networkWrites:{mode:'enforce',protection:'partial',http:'blocked-unless-allowlisted-read-post',webSockets:'refused-before-page-scripts',webTransport:'refused-before-page-scripts',webRtc:'refused-before-page-scripts',notBlocked:['GET/HEAD/OPTIONS side effects','Reporting/NEL uploads (not tested)']},
    authentication:'never-fabricated',
    externalUploads:false,
    telemetry:false,
    blockedTerms:DEFAULT_BLOCKED,
    allowedOrigins:[],
    redaction:['authorization','cookie','set-cookie','x-api-key','token','access_token','refresh_token','password','secret']
  };
}

export function mergeSafetyPolicy(overrides={}){
  const base=defaultSafetyPolicy();
  return {
    ...base,
    ...overrides,
    blockedTerms:[...new Set([...(base.blockedTerms||[]),...(overrides.blockedTerms||[])])],
    redaction:[...new Set([...(base.redaction||[]),...(overrides.redaction||[])])],
    allowedOrigins:[...new Set(overrides.allowedOrigins||base.allowedOrigins)]
  };
}
