// Built-in trust roots for artifacts signed by the WITNESS Authority.
//
// Only authentic production public keys, obtained from the production Authority and
// verified out of band (see docs/trust-roots.md), may be listed here. Never add a test,
// generated or locally minted key: anything in these sets is treated as a genuine paid
// license or an externally verified target grant.
//
// Both sets are intentionally empty until the production public keys are supplied. While
// they are empty, no license is "production" trusted and no public-site grant validates.
export const PRODUCTION_LICENSE_PUBLIC_KEYS = Object.freeze({});
export const PRODUCTION_TARGET_GRANT_PUBLIC_KEYS = Object.freeze({});

// Owner authorization grants (witness-owner-authorization.v1) are signed with a separate
// key from customer licenses. The owner's grant key is used by witness-auth grant --owner-key
// and verified by the hosted dashboard authentication route. This registry holds the public
// key(s) for verifying owner authorization grants only. Never add a customer license key or
// a test key to this registry.
export const PRODUCTION_OWNER_AUTH_PUBLIC_KEYS = Object.freeze({});

export const LICENSE_TRUST_PRODUCTION = 'production';
export const UNLICENSED_DEV = 'UNLICENSED-DEV';
export const UNLICENSED_DEV_ENV = 'WITNESS_UNLICENSED_DEV';

// Development mode is opt-in and exact: WITNESS_UNLICENSED_DEV=1. It only changes which
// license keys are accepted; target authorization and scope enforcement are unchanged.
export function isUnlicensedDevMode(env = process.env) {
  return env?.[UNLICENSED_DEV_ENV] === '1';
}

let warned = false;
export function warnUnlicensedDev(stream = process.stderr) {
  if (warned) return;
  warned = true;
  stream.write('[WITNESS ' + UNLICENSED_DEV + ']: development mode is on. This license is not a paid WITNESS license; outputs are stamped ' + UNLICENSED_DEV + '.\n');
}
