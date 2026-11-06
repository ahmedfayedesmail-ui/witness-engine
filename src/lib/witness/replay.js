import fs from 'node:fs/promises';
import path from 'node:path';
import { redactSensitiveUrlText } from './url-redaction.js';

function safe(value) { return JSON.stringify(String(value || '')); }

export async function writeReplayScript(output, finding) {
  const reproduction = finding?.evidence?.reproduction || finding?.reproduction || {};
  const url = reproduction.startUrl || finding?.page || '';
  const selector = reproduction.selector || finding?.evidence?.action?.selector || null;
  const actionText = reproduction.action || finding?.evidence?.action?.text || '';
  const dir = path.join(output, 'replay');
  await fs.mkdir(dir, { recursive: true });
  const stem = `${finding?.code || 'finding'}-${finding?.persona || 'unknown'}`.replace(/[^a-z0-9._-]+/gi, '_');
  const file = path.join(dir, `${stem}.mjs`);
  const target = selector
    ? `page.locator(${safe(selector)}).first().click()`
    : `page.getByText(${safe(actionText)}, { exact: true }).first().click()`;
  const code = `import { chromium } from 'playwright';\n\nconst browser = await chromium.launch({ headless: false });\nconst context = await browser.newContext();\nconst page = await context.newPage();\nawait page.goto(${safe(url)}, { waitUntil: 'domcontentloaded' });\nawait page.waitForTimeout(500);\n${actionText || selector ? `await ${target};\nawait page.waitForTimeout(750);` : ''}\nconsole.log(JSON.stringify({ url: page.url(), title: await page.title() }, null, 2));\nawait browser.close();\n`;
  await fs.writeFile(file, redactSensitiveUrlText(code));
  return path.relative(output, file).replaceAll(path.sep, '/');
}
