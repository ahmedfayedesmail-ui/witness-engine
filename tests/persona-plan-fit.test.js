import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { choosePersonas, fitAutoPersonasToPlan } from '../src/planner.js';
import { createDevelopmentLicense } from '../src/dev-license.js';
import { PLAN_FEATURES } from '../src/entitlements.js';

// These tests mint development licenses, which only development mode accepts.
process.env.WITNESS_UNLICENSED_DEV = '1';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'witness.js');
const REPO_URL = 'https://github.com/example-owner/persona-plan-fit';

test('auto runs one persona on a plan without collision analysis; Enterprise and explicit lists are unchanged', () => {
  const proposed = choosePersonas({requested: ['auto']});
  assert.deepEqual(proposed.map(p => p.id), ['guest', 'mobile', 'rtl']);
  for (const plan of ['free', 'pro']) {
    const fit = fitAutoPersonasToPlan({requested: ['auto'], personas: proposed, features: PLAN_FEATURES[plan]});
    assert.deepEqual(fit.personas.map(p => p.id), ['guest'], plan);
    assert.deepEqual(fit.reduction, {requested: 'auto', proposed: ['guest', 'mobile', 'rtl'], selected: ['guest'], reason: 'plan-without-multi-persona-collision'});
  }
  const enterprise = fitAutoPersonasToPlan({requested: ['auto'], personas: proposed, features: PLAN_FEATURES['enterprise-shield']});
  assert.deepEqual(enterprise.personas.map(p => p.id), ['guest', 'mobile', 'rtl']);
  assert.equal(enterprise.reduction, null);
  const explicit = fitAutoPersonasToPlan({requested: ['guest,customer'], personas: choosePersonas({requested: ['guest,customer']}), features: PLAN_FEATURES.pro});
  assert.deepEqual(explicit.personas.map(p => p.id), ['guest', 'customer']);
  assert.equal(explicit.reduction, null);
  // No personas named is the same as auto.
  assert.deepEqual(fitAutoPersonasToPlan({requested: [], personas: proposed, features: PLAN_FEATURES.pro}).personas.map(p => p.id), ['guest']);
});

async function licence(t, plan) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-persona-plan-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const dev = createDevelopmentLicense({plan, repoUrl: REPO_URL});
  await fs.writeFile(path.join(dir, 'license.json'), JSON.stringify(dev.license));
  await fs.writeFile(path.join(dir, 'license.pem'), dev.publicKeyPem);
  return {dir, args: ['--license', path.join(dir, 'license.json'), '--license-public-key', path.join(dir, 'license.pem'), '--repo-url', REPO_URL]};
}

// Nothing listens on 127.0.0.1:9 and no grant is given: a scan whose licence check passes stops at target
// authorization (exit 2) before any request is sent.
function scan(dir, args) {
  const r = spawnSync(process.execPath, [BIN, 'scan', '--url', 'http://127.0.0.1:9/', '--output', path.join(dir, 'run'), ...args],
    {cwd: dir, encoding: 'utf8', timeout: 30_000, env: {...process.env, WITNESS_LICENSE_FILE: '', WITNESS_LICENSE_PUBLIC_KEY: '', WITNESS_LICENSE_PUBLIC_KEYS: ''}});
  if (r.error) throw r.error;
  return {code: r.status, stderr: r.stderr};
}

test('Free and Pro scans with the default personas pass the licence check and say which persona runs', async (t) => {
  for (const plan of ['free', 'pro']) {
    const {dir, args} = await licence(t, plan);
    const defaults = scan(dir, args);
    assert.equal(defaults.code, 2, plan + ': ' + defaults.stderr);
    assert.match(defaults.stderr, /--personas auto proposed guest, mobile, rtl; .*only "guest" runs/);
    assert.match(defaults.stderr, /restricted network address/);
  }
  const {dir, args} = await licence(t, 'pro');
  const several = scan(dir, [...args, '--personas', 'guest,customer']);
  assert.equal(several.code, 13, several.stderr);
  assert.match(several.stderr, /Collision detection is exclusive to the Enterprise Shield plan/);
});

test('an Enterprise Shield scan keeps every persona auto proposes', async (t) => {
  const {dir, args} = await licence(t, 'enterprise-shield');
  const r = scan(dir, args);
  assert.equal(r.code, 2, r.stderr);
  assert.doesNotMatch(r.stderr, /--personas auto proposed/);
});
