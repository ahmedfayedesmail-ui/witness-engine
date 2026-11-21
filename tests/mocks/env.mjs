/**
 * Mock of `src/env.ts` for tests.
 *
 * The real module caches its parsed result on first call, so a test that needs
 * to switch between "configured" and "unconfigured" cannot drive it through
 * process.env alone. This mock reads `globalThis.__serverEnv` on every call
 * instead, so each test controls the configuration directly.
 */

export const publicEnv = { NEXT_PUBLIC_SITE_URL: undefined };

export function getServerEnv() {
  const env = globalThis.__serverEnv;
  if (!env) {
    throw new Error(
      "Test harness error: globalThis.__serverEnv is not set",
    );
  }
  return env;
}