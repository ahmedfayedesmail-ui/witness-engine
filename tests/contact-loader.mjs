/**
 * ESM loader for contact-route-handler tests.
 *
 * Combines three responsibilities:
 *   1. Resolves @/ path aliases → src/  (like the base loader)
 *   2. Redirects real modules to mocks:
 *        resend          → tests/mocks/resend.mjs
 *        next/server     → tests/mocks/next-server.mjs
 *        @/env           → tests/mocks/env.mjs
 *   3. Strips TypeScript types from .ts files so Node can execute them.
 *
 * The loader self-registers via globalPreload() so the ESM resolve/load hooks
 * actually fire — without that, --import only evaluates the module's top-level
 * code and does not register the hooks for subsequent imports.
 *
 * Usage: node --import ./tests/contact-loader.mjs --test tests/contact-route-handler.test.js
 */

import { pathToFileURL, fileURLToPath } from "node:url";
import { resolve as resolvePath } from "node:path";
import { existsSync } from "node:fs";

const ROOT = resolvePath(fileURLToPath(import.meta.url), "../..");
const ALIAS_PREFIX = "@/";
const ALIAS_TARGET = resolvePath(ROOT, "src");
const MOCK_DIR = pathToFileURL(resolvePath(ROOT, "tests/mocks")).href;

// @/env specifically → mock (must be checked before the general @/ rule).
const ENV_ALIAS = "@/env";
const ENV_MOCK = `${MOCK_DIR}/env.mjs`;

// Aliases that map to a sub-path in src (directory → specific mock).
// Key is the @/ specifier; value is the mock file URL.
const PATH_MOCKS = {
  "@/lib/api": `${MOCK_DIR}/api.mjs`,
};

// Bare specifiers that should resolve to mocks instead of node_modules.
const REWRITES = {
  resend: `${MOCK_DIR}/resend.mjs`,
  "next/server": `${MOCK_DIR}/next-server.mjs`,
};

export function resolve(specifier, context, nextResolve) {
  // 1. @/env → env mock
  if (specifier === ENV_ALIAS) {
    return { shortCircuit: true, url: ENV_MOCK };
  }

  // 2. Specific @/ path mocks (e.g. @/lib/api → api.mjs)
  if (specifier in PATH_MOCKS) {
    return { shortCircuit: true, url: PATH_MOCKS[specifier] };
  }

  // 3. Bare-specifier rewrites (resend, next/server)
  if (specifier in REWRITES) {
    return { shortCircuit: true, url: REWRITES[specifier] };
  }

  // 3. General @/ alias → src/
  if (specifier.startsWith(ALIAS_PREFIX)) {
    const relativePath = specifier.slice(ALIAS_PREFIX.length);
    const absolutePath = resolvePath(ALIAS_TARGET, relativePath);

    // Attempt resolution in priority order:
    // 1. Exact .ts file (e.g. src/env.ts, src/lib/rate-limit.ts)
    // 2. Directory index (e.g. src/lib/api/index.ts)
    // 3. Bare path (fallback for .js or pre-resolved)
    if (existsSync(absolutePath + ".ts")) {
      return nextResolve(pathToFileURL(absolutePath + ".ts").href, context);
    }
    if (existsSync(absolutePath + "/index.ts")) {
      return nextResolve(pathToFileURL(absolutePath + "/index.ts").href, context);
    }
    // Bare path falls through to Node's resolution (handles .js etc.)
    return nextResolve(pathToFileURL(absolutePath).href, context);
  }

  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  // Delegate all loading to Node's native handlers.
  // With --experimental-strip-types, Node handles .ts stripping automatically.
  // We only need this hook to exist; the resolve() hook above does all the work.
  return nextLoad(url, context);
}

// Self-register so --import actually wires the hooks into the module system.
// Without this, the resolve()/load() functions are never called.
export async function globalPreload() {
  return `
    import { register } from 'node:module';
    register('./tests/contact-loader.mjs', import.meta.url);
  `;
}
