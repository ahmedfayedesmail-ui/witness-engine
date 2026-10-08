import fs from 'node:fs/promises';

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateCookie(cookie, index) {
  if (!plainObject(cookie)) throw new Error(`Storage state cookie ${index} must be an object.`);
  for (const field of ['name','value','domain']) {
    if (typeof cookie[field] !== 'string' || !cookie[field]) {
      throw new Error(`Storage state cookie ${index} requires a non-empty ${field}.`);
    }
  }
  if (cookie.path !== undefined && typeof cookie.path !== 'string') throw new Error(`Storage state cookie ${index} path must be a string when present.`);
}

function validateOrigin(origin, index) {
  if (!plainObject(origin)) throw new Error(`Storage state origin ${index} must be an object.`);
  if (typeof origin.origin !== 'string' || !origin.origin) throw new Error(`Storage state origin ${index} requires an origin.`);
  let parsed;
  try { parsed = new URL(origin.origin); } catch { throw new Error(`Storage state origin ${index} is not a valid URL.`); }
  if (!['http:','https:'].includes(parsed.protocol)) throw new Error(`Storage state origin ${index} must use http or https.`);
  if (origin.localStorage !== undefined && !Array.isArray(origin.localStorage)) {
    throw new Error(`Storage state origin ${index} localStorage must be an array.`);
  }
  for (const [entryIndex, item] of (origin.localStorage || []).entries()) {
    if (!plainObject(item) || typeof item.name !== 'string') throw new Error(`Storage state localStorage entry ${index}.${entryIndex} requires a string name.`);
    if (item.value !== undefined && typeof item.value !== 'string') throw new Error(`Storage state localStorage entry ${index}.${entryIndex} value must be a string.`);
  }
}

export function validateStorageState(state, {source='inline'} = {}) {
  if (!plainObject(state)) throw new Error(`Invalid storage state from ${source}: expected an object.`);
  if (!Array.isArray(state.cookies)) throw new Error(`Invalid storage state from ${source}: cookies must be an array.`);
  if (!Array.isArray(state.origins)) throw new Error(`Invalid storage state from ${source}: origins must be an array.`);
  state.cookies.forEach(validateCookie);
  state.origins.forEach(validateOrigin);
  return {
    cookies: state.cookies.map(cookie => ({...cookie})),
    origins: state.origins.map(origin => ({
      ...origin,
      localStorage: (origin.localStorage || []).map(item => ({...item}))
    }))
  };
}

export async function loadStorageState(raw, {source='storage state'} = {}) {
  if (raw === null || raw === undefined) return {cookies:[], origins:[]};
  let parsed;
  if (typeof raw === 'string') {
    let text;
    try {
      text = await fs.readFile(raw, 'utf8');
    } catch (error) {
      throw new Error(`Could not read ${source} file "${raw}": ${String(error?.message || error)}`);
    }
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error(`Invalid JSON in ${source} file "${raw}": ${String(error?.message || error)}`);
    }
  } else {
    parsed = raw;
  }
  return validateStorageState(parsed, {source});
}
