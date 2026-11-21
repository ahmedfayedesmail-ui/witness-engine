const PERSONAS = {
  guest: { id:'guest', label:'Guest', description:'Unauthenticated visitor exploring public behavior.', viewport:{width:390,height:844}, locale:'en-EG', roleKeywords:['guest','anonymous','public'], safeActionMode:'strict' },
  customer: { id:'customer', label:'Customer', description:'End user looking for products, details, forms and normal self-service flows.', viewport:{width:390,height:844}, locale:'en-EG', roleKeywords:['customer','buyer','user','account'], safeActionMode:'strict' },
  seller: { id:'seller', label:'Seller', description:'Merchant using catalog, inventory and seller-facing controls.', viewport:{width:390,height:844}, locale:'en-EG', roleKeywords:['seller','merchant','vendor','store'], safeActionMode:'strict' },
  admin: { id:'admin', label:'Admin', description:'Staff user exercising operational administration surfaces.', viewport:{width:390,height:844}, locale:'en-EG', roleKeywords:['admin','staff','administrator'], safeActionMode:'strict' },
  owner: { id:'owner', label:'Owner', description:'Privileged governance user. Destructive actions remain blocked by default.', viewport:{width:390,height:844}, locale:'en-EG', roleKeywords:['owner','superadmin','governance'], safeActionMode:'strict' },
  unauthorized: { id:'unauthorized', label:'Unauthorized', description:'User without the permission expected for a protected surface.', viewport:{width:390,height:844}, locale:'en-EG', roleKeywords:['unauthorized','forbidden','denied'], safeActionMode:'strict' },
  mobile: { id:'mobile', label:'Mobile', description:'Small-screen browser profile used to surface layout and touch-target issues.', viewport:{width:390,height:844}, locale:'en-EG', roleKeywords:['mobile','responsive'], safeActionMode:'strict' },
  rtl: { id:'rtl', label:'RTL', description:'Arabic/RTL rendering profile for localization and layout contradictions.', viewport:{width:390,height:844}, locale:'ar-EG', roleKeywords:['rtl','arabic','ar-eg'], safeActionMode:'strict' },
  desktop: { id:'desktop', label:'Desktop', description:'Wide-screen browser profile for desktop-only layout and navigation checks.', viewport:{width:1440,height:900}, locale:'en-EG', roleKeywords:['desktop','wide'], safeActionMode:'strict' }
};

export function resolvePersona(name='guest') {
  const key=String(name).trim().toLowerCase();
  return PERSONAS[key] || { ...PERSONAS.guest, id:key, label:key, description:`Custom persona profile: ${key}` };
}
export function listPersonas() { return Object.values(PERSONAS).map(({id,label,description})=>({id,label,description})); }
export function buildPersonaMatrix(names=['guest']) { return [...new Set(names.flatMap(v=>String(v).split(',').map(s=>s.trim()).filter(Boolean)))].map(resolvePersona); }

export const SAFE_ACTION_TERMS = /^(open(?:\s+menu)?|view(?:\s+details)?|show|details|learn more|next|previous|back|menu|expand|collapse|continue|read more|see more|filter|sort|view all|browse|discover|more)$/i;
export const BLOCKED_ACTION_TERMS = /(delete|remove|destroy|pay|purchase|buy|checkout|place order|submit order|save|confirm|approve|reject|publish|refund|cancel|logout|sign out|send|transfer|withdraw|charge|change password|reset password|subscribe|upgrade|downgrade)/i;
export const HUMAN_GATE_ACTION_TERMS = /(captcha|recaptcha|hcaptcha|i'?m not a robot|verify (?:you are|that you are) human|verification code|one[- ]time code|one[- ]time password|\botp\b|\bmfa\b|multi[- ]factor|security code|authenticator app|passkey|security key)/i;

export function personaCanUseProfile(persona, profilePath) {
  return Boolean(profilePath);
}
