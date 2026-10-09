import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {auditCompatibilityEvidence} from '../src/compatibility-contract.js';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const matrixPath = path.join(ROOT, 'docs', 'compatibility-matrix.v1.json');
const evidencePath = path.join(ROOT, 'docs', 'compatibility-evidence', 'frameworks-v1.json');
const strict = process.argv.slice(2).includes('--strict');

const matrix = JSON.parse(await fs.readFile(matrixPath, 'utf8'));
const evidence = JSON.parse(await fs.readFile(evidencePath, 'utf8'));
const audit = auditCompatibilityEvidence(matrix, evidence);

const report = {
  ...audit,
  strictRequested: strict,
  sources: {
    matrix: path.relative(ROOT, matrixPath),
    evidence: path.relative(ROOT, evidencePath)
  },
  exitPolicy: strict
    ? 'non-zero when any claimable category lacks traceable proof'
    : 'report-only; legacy provenance gaps are surfaced but do not fail by default'
};

console.log(JSON.stringify(report, null, 2));

if (!audit.valid) {
  const examples = audit.gaps.slice(0, 8).map(item => item.id).join(', ');
  console.warn(
    `::warning title=Compatibility evidence traceability::${audit.untraceableCount}/${audit.claimableCategoryCount} claimable categories need stronger provenance. First gaps: ${examples}`
  );
}

if (strict && !audit.valid) process.exitCode = 1;
