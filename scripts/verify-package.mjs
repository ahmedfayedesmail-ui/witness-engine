#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';

const pkg = JSON.parse(await fs.readFile('package.json', 'utf8'));
const errors = [];

if (pkg.private === true) errors.push('package.json must not be private for a public release.');
if (pkg.publishConfig?.access !== 'public') errors.push('publishConfig.access must be public.');
if (!Array.isArray(pkg.files) || pkg.files.length === 0) errors.push('package.json must define an explicit files allowlist.');
if (!pkg.bin?.witness) errors.push('package.json must expose the witness binary.');

// Under `npm run`, npm_execpath names npm's own CLI: running it with this node avoids spawning npm.cmd, which
// Windows refuses to start without a shell.
const npmCli = /npm-cli\.js$/.test(process.env.npm_execpath || '') ? process.env.npm_execpath : null;
const packArgs = ['pack', '--dry-run', '--json', '--ignore-scripts'];
const raw = npmCli ? execFileSync(process.execPath, [npmCli, ...packArgs], {encoding:'utf8'}) : execFileSync('npm', packArgs, {encoding:'utf8'});
const manifest = JSON.parse(raw)[0];
const files = manifest.files.map(entry => entry.path).sort();

const forbiddenPatterns = [
  /^fixtures\//,
  /^tests\//,
  /^runs\//,
  /(^|\/)\.env(?:\.|$)/i,
  /(^|\/).*\.(?:pem|key|p12|pfx)$/i,
];

for (const file of files) {
  if (forbiddenPatterns.some(re => re.test(file))) errors.push(`Forbidden publish artifact included: ${file}`);
}

const required = ['package.json','README.md','LICENSE','CHANGELOG.md','bin/witness.js','src/scanner.js','src/authorization.js'];
for (const file of required) {
  if (!files.includes(file)) errors.push(`Required publish artifact missing: ${file}`);
}

const topLevel = new Set(files.map(f => f.split('/')[0]));
const allowedTopLevel = new Set(['package.json','README.md','LICENSE','CHANGELOG.md','bin','src','scripts','docs','examples','services','witness.config.example.json','profiles.example.json']);
for (const entry of topLevel) {
  if (!allowedTopLevel.has(entry)) errors.push(`Unexpected top-level publish entry: ${entry}`);
}

const sizeKb = Math.round((manifest.size || 0) / 1024);
console.log(JSON.stringify({
  schema: 'witness-package-check.v1',
  package: `${pkg.name}@${pkg.version}`,
  files: files.length,
  sizeKb,
  safePublishSet: errors.length === 0,
  forbiddenClasses: ['fixtures', 'tests', 'runs', '.env', 'private-key formats'],
}, null, 2));

if (errors.length) {
  console.error('\nWITNESS PACKAGE CHECK FAILED');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}
