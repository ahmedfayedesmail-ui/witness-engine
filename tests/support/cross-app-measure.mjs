// Run every cross-application scenario against a WITNESS source tree and print metrics and checks.
// Usage: node tests/support/cross-app-measure.mjs [path-to-src] [scenario-id...]
import path from 'node:path';
import { SCENARIOS, runScenario } from './cross-app-scenarios.mjs';

const args = process.argv.slice(2);
const src = path.resolve(args[0] && !args[0].startsWith('S') ? args.shift() : new URL('../../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const only = new Set(args);
console.log(`source: ${src}`);
let passed = 0; let total = 0;
for (const scenario of SCENARIOS.filter(s => !only.size || only.has(s.id))) {
  try {
    const out = await runScenario(src, scenario);
    const ok = out.checks.filter(c => c.pass).length;
    passed += ok; total += out.checks.length;
    console.log(`\n${out.id}  ${ok}/${out.checks.length}  ${JSON.stringify(out.metrics)}`);
    for (const c of out.checks) console.log(`  ${c.pass ? 'pass' : 'FAIL'}  ${c.name}`);
  } catch (e) {
    console.log(`\n${scenario.id}  ERROR  ${String(e?.message || e).slice(0, 300)}`);
  }
}
console.log(`\nchecks passed: ${passed}/${total}`);
