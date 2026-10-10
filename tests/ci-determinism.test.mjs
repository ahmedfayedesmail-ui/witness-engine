import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const WORKFLOWS = path.resolve('.github/workflows');

test('CI workflows keep supply-chain inputs immutable and runtime versions exact', () => {
  const files = fs.readdirSync(WORKFLOWS)
    .filter(name => /\.(yml|yaml)$/i.test(name))
    .map(name => path.join(WORKFLOWS, name));

  assert.ok(files.length > 0, 'Expected at least one GitHub Actions workflow.');

  const violations = [];
  for (const file of files) {
    const relative = path.relative(process.cwd(), file);
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);

    for (const [index, raw] of lines.entries()) {
      const line = raw.trim();

      if (line.startsWith('uses:')) {
        const value = line.slice('uses:'.length).trim().split(/\s+#/)[0].trim();
        if (!/@[0-9a-f]{40}$/i.test(value)) {
          violations.push(relative + ':' + (index + 1) + ': mutable action reference: ' + value);
        }
      }

      if (/^image:\s*/i.test(line)) {
        const value = line.replace(/^image:\s*/i, '').split(/\s+#/)[0].trim();
        if (!/@sha256:[0-9a-f]{64}$/i.test(value)) {
          violations.push(relative + ':' + (index + 1) + ': mutable image reference: ' + value);
        }
      }

      if (/^node-version:\s*/i.test(line)) {
        const value = line.replace(/^node-version:\s*/i, '').split(/\s+#/)[0].trim();
        if (value !== '24.21.0') {
          violations.push(relative + ':' + (index + 1) + ': non-exact Node runtime: ' + value);
        }
      }

      if (/^run:\s*npm\s+install\b/i.test(line)) {
        violations.push(relative + ':' + (index + 1) + ': WITNESS dependency install must use npm ci.');
      }

      if (/^runs-on:\s*ubuntu-latest\s*$/i.test(line)) {
        violations.push(relative + ':' + (index + 1) + ': mutable ubuntu-latest runner.');
      }
    }
  }

  assert.deepEqual(violations, []);
});

test('onboarding preflight installs Chromium before asserting environment readiness', () => {
  const ci = fs.readFileSync(path.join(WORKFLOWS, 'ci.yml'), 'utf8');
  const install = ci.indexOf('      - name: Install Chromium for onboarding environment readiness');
  const smoke = ci.indexOf('      - name: Run onboarding CLI smoke against a local fixture');
  assert.ok(install >= 0, 'Onboarding job must install its browser runtime explicitly.');
  assert.ok(smoke > install, 'Browser installation must precede the onboarding runtime readiness assertion.');
  assert.ok(ci.slice(install, smoke).includes('run: npx playwright install chromium'));
});

