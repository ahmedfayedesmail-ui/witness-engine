import fs from 'node:fs/promises';
import path from 'node:path';
import { sanitizeEvidencePayload } from './evidence-sanitizer.js';


function safeName(value) {
  return String(sanitizeEvidencePayload('replay.filename', String(value || 'finding')))
    .replace(/[^a-z0-9._-]+/gi, '_')
    .slice(0, 100);
}
function safe(value) { return JSON.stringify(sanitizeEvidencePayload('replay.script.field', String(value || ''))); }


export async function writeReplayScript(output, finding) {
  const reproduction = finding?.evidence?.reproduction || finding?.reproduction || {};
  const action = finding?.evidence?.action || {};
  const fields = sanitizeEvidencePayload('replay.script', {
    url: reproduction.startUrl || finding?.page || '',
    selector: reproduction.selector || action.selector || null,
    actionText: reproduction.action || action.text || '',
    code: finding?.code || 'finding',
    persona: finding?.persona || 'unknown'
  });
  const url = fields.url || '';
  const selector = fields.selector || null;
  const actionText = fields.actionText || '';
  const dir = path.join(output, 'replay');
  await fs.mkdir(dir, { recursive: true });
  const stem = safeName(`${fields.code || 'finding'}-${fields.persona || 'unknown'}`);
  const file = path.join(dir, `${stem}.mjs`);
  const target = selector
    ? `page.locator(${safe(selector)}).first().click()`
    : `page.getByText(${safe(actionText)}, { exact: true }).first().click()`;
  const code = `import { chromium } from 'playwright';\n\nconst browser = await chromium.launch({ headless: false });\nconst context = await browser.newContext();\nconst page = await context.newPage();\nawait page.goto(${safe(url)}, { waitUntil: 'domcontentloaded' });\nawait page.waitForTimeout(500);\n${actionText || selector ? `await ${target};\nawait page.waitForTimeout(750);` : ''}\nconsole.log(JSON.stringify({ url: page.url(), title: await page.title() }, null, 2));\nawait browser.close();\n`;
  await fs.writeFile(file, code);
  return path.relative(output, file).replaceAll(path.sep, '/');
}
