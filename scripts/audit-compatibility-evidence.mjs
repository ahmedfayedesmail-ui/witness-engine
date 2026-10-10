import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {auditCompatibilityEvidence} from '../src/compatibility-contract.js';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const packagePath = path.join(ROOT, 'package.json');
const matrixPath = path.join(ROOT, 'docs', 'compatibility-matrix.v1.json');
const evidencePath = path.join(ROOT, 'docs', 'compatibility-evidence', 'frameworks-v1.json');
const strict = process.argv.slice(2).includes('--strict');

function expectedRepositoryFromPackage(pkg) {
  const raw = typeof pkg?.repository === 'string' ? pkg.repository : pkg?.repository?.url;
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('package.json must identify the source repository before CI evidence can be audited.');
  }
  const normalizedUrl = raw.trim().replace(/^git\+/i, '').replace(/\.git$/i, '');
  let url;
  try {
    url = new URL(normalizedUrl);
  } catch {
    throw new Error('package.json repository URL is invalid.');
  }
  const parts = url.pathname.split('/').filter(Boolean);
  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'github.com' || parts.length !== 2) {
    throw new Error('Compatibility CI evidence audit currently requires a canonical GitHub owner/repository URL.');
  }
  return parts.join('/');
}

const pkg = JSON.parse(await fs.readFile(packagePath, 'utf8'));
const matrix = JSON.parse(await fs.readFile(matrixPath, 'utf8'));
const evidence = JSON.parse(await fs.readFile(evidencePath, 'utf8'));
const expectedRepositoryFullName = expectedRepositoryFromPackage(pkg);
const audit = auditCompatibilityEvidence(matrix, evidence, {expectedRepositoryFullName});

const report = {
  ...audit,
  strictRequested: strict,
  expectedRepositoryFullName,
  sources: {
    package: path.relative(ROOT, packagePath),
    matrix: path.relative(ROOT, matrixPath),
    evidence: path.relative(ROOT, evidencePath)
  },
  exitPolicy: strict
    ? 'non-zero when any claimable category lacks traceable proof'
    : 'report-only; legacy provenance gaps are surfaced but do not fail by default; no remote run lookup or digest recomputation is performed'
};

console.log(JSON.stringify(report, null, 2));

if (!audit.valid) {
  const examples = audit.gaps.slice(0, 8).map(item => item.id).join(', ');
  console.warn(
    `::warning title=Compatibility evidence traceability::${audit.untraceableCount}/${audit.claimableCategoryCount} claimable categories need stronger provenance. First gaps: ${examples}`
  );
}

if (strict && !audit.valid) process.exitCode = 1;
