import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runScenario } from './support/cross-app-scenarios.mjs';
import { HELD_OUT } from './support/held-out-scenarios.mjs';

async function launchable() {
  try { const {chromium} = await import('playwright'); const b = await chromium.launch({headless: true}); await b.close(); return true; } catch { return false; }
}

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

// Held-out application shapes (verdicts fixed in tests/support/held-out-scenarios.mjs before the first run),
// plus the oracle: WITNESS's verdict per check against ground truth from the fixture's own backend state.
for (const scenario of HELD_OUT) {
  test(`held-out ${scenario.id}: ${scenario.shape}`, async (t) => {
    if (!(await launchable())) { t.skip('Playwright Chromium is not installed'); return; }
    const out = await runScenario(SRC, scenario);
    for (const check of out.checks) assert.ok(check.pass, `${check.name} — metrics: ${JSON.stringify(out.metrics)}`);
    for (const cell of out.oracle) assert.ok(!['false-positive', 'false-negative', 'unwarranted-conclusion', 'missed-detection'].includes(cell.cell), `oracle ${cell.checkId}: ${cell.cell}`);
  });
}
