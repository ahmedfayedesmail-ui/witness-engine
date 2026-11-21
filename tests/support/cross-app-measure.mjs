// Run every cross-application scenario (and the held-out set) against a WITNESS source tree and print
// metrics, checks and oracle cells. Usage: node tests/support/cross-app-measure.mjs [path-to-src] [scenario-id...]
import path from 'node:path';
import { SCENARIOS, runScenario } from './cross-app-scenarios.mjs';
import { HELD_OUT } from './held-out-scenarios.mjs';
import { summarizeCells } from './oracle-score.mjs';

const args = process.argv.slice(2);
const src = path.resolve(args[0] && !/^[SH]\d/.test(args[0]) ? args.shift() : new URL('../../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const only = new Set(args);
console.log(`source: ${src}`);
let passed = 0; let total = 0; const cells = [];
for (const scenario of [...SCENARIOS, ...HELD_OUT].filter(s => !only.size || only.has(s.id))) {
  try {
    const out = await runScenario(src, scenario);
    const ok = out.checks.filter(c => c.pass).length;
    passed += ok; total += out.checks.length; cells.push(...out.oracle);
    console.log(`\n${out.id}  ${ok}/${out.checks.length}  ${JSON.stringify(out.metrics)}`);
    for (const c of out.checks) console.log(`  ${c.pass ? 'pass' : 'FAIL'}  ${c.name}`);
    for (const c of out.oracle) console.log(`  oracle  ${c.checkId}: ${c.cell} (verdict ${c.verdict})`);
  } catch (e) {
    console.log(`\n${scenario.id}  ERROR  ${String(e?.message || e).slice(0, 300)}`);
  }
}
console.log(`\nchecks passed: ${passed}/${total}`);
console.log(`oracle: ${JSON.stringify(summarizeCells(cells))}`);
