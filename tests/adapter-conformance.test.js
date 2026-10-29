// Conformance suite every read-only backend adapter must pass. It is written against the adapter contract
// (ADAPTERS in src/operation-safety.js), not against PostgREST, so a new adapter is accepted by passing it.
// Properties are checked on seeded random inputs (deterministic: a failure reproduces with the same seed),
// plus metamorphic relations: reordering arguments never changes the decision, and adding a null argument
// to an accepted call makes it refused when the adapter declares nulls unsupported.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ADAPTERS, parseReadOnlyBackends } from '../src/operation-safety.js';
import { requiredFor } from '../src/interventions.js';
import { outcomeForReason, OUTCOME_CLASSES } from '../src/outcomes.js';

const ASSURANCE_LEVELS = new Set(['protocol-documented', 'independently-verified', 'owner-declared-unverified']);
const SEED = 20261029;

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (r, list) => list[Math.floor(r() * list.length)];
const STRINGS = ['tea', 'a b', 'x,y', '{1}', 'quote"', 'back\\slash', '', 'null', 'NULL', 'eq.5', 'a&b=c', '%20', 'ünï', '😀', ' lead', '42'];
const NUMBERS = [0, 1, -7, 3.25, 2 ** 53 + 2, 1e21, -0.5, 9007199254740991];
const NAMES = ['p_id', 'p_region', 'limit', 'select', 'order', '1bad', 'p-dash', 'P_Upper', 'p_long_name_value'];
function value(r, depth = 0) {
  const k = r();
  if (k < 0.3) return pick(r, STRINGS);
  if (k < 0.5) return pick(r, NUMBERS);
  if (k < 0.6) return r() < 0.5;
  if (k < 0.68) return null;
  if (k < 0.85 && depth === 0) return Array.from({length: Math.floor(r() * 3)}, () => value(r, 1));
  return depth === 0 ? {nested: pick(r, STRINGS)} : pick(r, STRINGS);
}
function args(r) {
  const out = {};
  const n = Math.floor(r() * 4);
  for (let i = 0; i < n; i += 1) out[pick(r, NAMES) + (r() < 0.5 ? '' : String(i))] = value(r);
  return out;
}
const reversed = (o) => Object.fromEntries(Object.entries(o).reverse());

for (const [id, adapter] of Object.entries(ADAPTERS)) {
  const backends = parseReadOnlyBackends({readOnlyBackends: [{adapter: id, origin: 'https://api.example.test', functions: ['read_fn'], tables: ['read_table'], reason: 'conformance'}]});
  const backend = backends[0];

  test(`${id}: declares capabilities and what each safety claim rests on`, () => {
    assert.equal(adapter.id, id);
    assert.ok(Number.isInteger(adapter.version) && adapter.version >= 1);
    assert.ok(['supported', 'unsupported'].includes(adapter.capabilities.nullArguments));
    for (const fn of ['encodeArguments', 'rewrite', 'authorizeRead', 'readUrl']) assert.equal(typeof adapter[fn], 'function', fn);
    for (const [claim, a] of Object.entries(adapter.assurance)) {
      assert.ok(ASSURANCE_LEVELS.has(a.level), `${claim}: unknown assurance level ${a.level}`);
      assert.ok(a.basis, `${claim}: no basis`);
      if (a.level === 'owner-declared-unverified') assert.ok(claim !== 'readOnlyEnforcement', 'read-only enforcement must not rest on the owner alone');
    }
    // Backend identity cannot be established from inside a scan; an adapter claiming so must say how.
    if (adapter.assurance.backendIdentity?.level === 'independently-verified') assert.ok(adapter.assurance.backendIdentity.method);
  });

  test(`${id}: argument encoding is total, exact in names, order-invariant and refuses what it cannot represent`, () => {
    const r = rng(SEED);
    let accepted = 0; let refused = 0;
    for (let i = 0; i < 600; i += 1) {
      const a = args(r);
      const out = adapter.encodeArguments(a);
      assert.ok(Boolean(out.params) !== Boolean(out.reason), 'exactly one of params or reason');
      // Deterministic, and reordering keys never changes the decision.
      assert.deepEqual(adapter.encodeArguments(a), out);
      assert.equal(Boolean(adapter.encodeArguments(reversed(a)).reason), Boolean(out.reason));
      if (out.reason) {
        refused += 1;
        assert.ok(requiredFor(out.reason), `refusal ${out.reason} has no coverage-limit message`);
        assert.ok(out.argument === undefined || Object.hasOwn(a, out.argument), 'a named argument exists in the input');
        continue;
      }
      accepted += 1;
      // No argument is omitted, added or renamed.
      assert.deepEqual(out.params.map(([n]) => n).sort(), Object.keys(a).sort());
      // Scalar strings travel verbatim.
      for (const [name, text] of out.params) if (typeof a[name] === 'string') assert.equal(text, a[name]);
      // Metamorphic: adding a null makes an accepted call refused when nulls are unsupported.
      if (adapter.capabilities.nullArguments === 'unsupported') assert.equal(adapter.encodeArguments({...a, p_extra_null: null}).reason, 'read-only-argument-null');
    }
    assert.ok(accepted > 50 && refused > 50, `both branches exercised (accepted ${accepted}, refused ${refused})`);
  });

  test(`${id}: reads are authorized only for declared operations with read methods`, () => {
    const r = rng(SEED + 1);
    const base = backend.origin + backend.basePath;
    for (let i = 0; i < 300; i += 1) {
      const name = pick(r, ['read_fn', 'read_table', 'write_fn', 'users', 'read_fn_2', '', 'rpc', '..', 'read%5Ffn']);
      const kind = pick(r, ['rpc/', '']);
      const method = pick(r, ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH', 'get']);
      const decision = adapter.authorizeRead(backend, new URL(base + '/' + kind + name), method);
      const declared = (kind === 'rpc/' && name === 'read_fn') || (kind === '' && name === 'read_table');
      const readMethod = ['GET', 'HEAD'].includes(method.toUpperCase());
      assert.equal(decision.authorized === true, declared && readMethod, `${method} ${kind}${name}`);
      if (!decision.authorized) assert.ok(['backend_method_not_read_only', 'backend_operation_not_authorized'].includes(decision.reason));
      if (decision.authorized) assert.equal(decision.operation.semantics, 'read');
    }
  });

  test(`${id}: a rewrite only ever produces a read, and only for a declared function`, () => {
    const r = rng(SEED + 2);
    for (let i = 0; i < 300; i += 1) {
      const fn = pick(r, ['read_fn', 'write_fn', 'read_table']);
      const body = JSON.stringify(args(r));
      const out = adapter.rewrite(backend, new URL(backend.origin + backend.basePath + '/rpc/' + fn), {postData: body, headers: {'content-type': 'application/json'}});
      if (!out.allowed) { assert.ok(requiredFor(out.reason), `refusal ${out.reason} has no coverage-limit message`); continue; }
      assert.equal(fn, 'read_fn');
      assert.equal(out.rewrite.method, 'GET');
      assert.ok(!('body' in out.rewrite) && !('postData' in out.rewrite));
      assert.ok(!Object.keys(out.rewrite.headers).some(h => ['content-type', 'content-length'].includes(h.toLowerCase())));
    }
  });

  test(`${id}: every observation refusal maps to an outcome class with what would make it checkable`, () => {
    const reasons = new Set();
    const r = rng(SEED + 3);
    for (let i = 0; i < 200; i += 1) {
      const out = adapter.readUrl(backend, {function: pick(r, ['read_fn', 'write_fn']), args: args(r)});
      if (out.reason) reasons.add(out.reason); else assert.ok(new URL(out.url).pathname.endsWith('/rpc/read_fn'));
    }
    for (const reason of reasons) {
      const o = outcomeForReason(reason);
      assert.ok(OUTCOME_CLASSES.includes(o.class));
      assert.equal(o.class, 'unsupported', reason);
      assert.ok(o.needs, reason);
    }
  });
}
