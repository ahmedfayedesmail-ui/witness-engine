import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENARIOS, runScenario } from './support/cross-app-scenarios.mjs';

async function launchable() {
  try { const {chromium} = await import('playwright'); const b = await chromium.launch({headless: true}); await b.close(); return true; } catch { return false; }
}

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

// Real-browser scans of small local applications with different shapes. Each check is the verdict the
// scenario file fixed in advance; see tests/support/cross-app-scenarios.mjs.
for (const scenario of SCENARIOS) {
  test(`cross-app ${scenario.id}: ${scenario.shape}`, async (t) => {
    if (!(await launchable())) { t.skip('Playwright Chromium is not installed'); return; }
    const out = await runScenario(SRC, scenario);
    for (const check of out.checks) assert.ok(check.pass, `${check.name} — metrics: ${JSON.stringify(out.metrics)}`);
    // Where the fixture states ground truth, no conclusion may contradict it.
    for (const cell of out.oracle) assert.ok(!['false-positive', 'false-negative', 'unwarranted-conclusion', 'missed-detection'].includes(cell.cell), `oracle ${cell.checkId}: ${cell.cell}`);
  });
}
