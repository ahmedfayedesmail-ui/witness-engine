/**
 * Node.js ESM loader to resolve Next.js path aliases in tests.
 * Maps @/* → src/* (as defined in tsconfig.json paths).
 * Handles nested imports by re-invoking resolution on loaded modules.
 *
 * Usage: node --import ./tests/loader.mjs --test tests/foo.test.js
 */
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolve as resolvePath } from 'node:path';

const ROOT = resolvePath(fileURLToPath(import.meta.url), '../..');
const ALIAS_PREFIX = '@/';
const ALIAS_TARGET = resolvePath(ROOT, 'src');

export function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith(ALIAS_PREFIX)) {
    const relativePath = specifier.slice(ALIAS_PREFIX.length);
    const absolutePath = resolvePath(ALIAS_TARGET, relativePath);
    return nextResolve(pathToFileURL(absolutePath).href, context);
  }
  return nextResolve(specifier, context);
}

export async function globalPreload() {
  return `
    import { register } from 'node:module';
    register('./tests/loader.mjs', import.meta.url);
  `;
}
