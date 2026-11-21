import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAutoMappingBenchmarkCorpus } from '../benchmarks/auto-mapping-corpus.js';
import { evaluateProcessCsvMappingBenchmark } from '../src/process-csv-mapping-benchmark.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const force = args.includes('--force');
const outputIndex = args.indexOf('--output');
const outputPath = outputIndex >= 0 ? args[outputIndex + 1] : null;
if (outputIndex >= 0 && (!outputPath || outputPath.startsWith('--'))) throw new Error('--output requires a path.');
if (checkOnly && outputPath) throw new Error('--check cannot be combined with --output.');
for (const arg of args) if (!['--check', '--force', '--output'].includes(arg) && !(outputIndex >= 0 && arg === outputPath)) throw new Error(`Unknown option: ${arg}`);

const fixtures = buildAutoMappingBenchmarkCorpus();
const report = evaluateProcessCsvMappingBenchmark(fixtures);
const summary = {
  schema: report.schema,
  fixtureCount: report.fixtureCount,
  positiveFixtureCount: report.positiveFixtureCount,
  negativeFixtureCount: report.negativeFixtureCount,
  metrics: report.metrics,
  safetyGates: report.safetyGates,
  gatePassed: report.gatePassed,
  scope: report.scope
};
if (outputPath) {
  const target = path.resolve(outputPath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temporary = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`);
  try {
    const handle = await fs.open(temporary, 'wx', 0o600);
    try {
      await handle.writeFile(`${JSON.stringify(report, null, 2)}\n`, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (force) {
      await fs.rename(temporary, target);
    } else {
      // A hard link is an atomic no-clobber publication within the same directory.
      await fs.link(temporary, target).catch((error) => {
        if (error.code === 'EEXIST') throw new Error(`Output already exists: ${target}; pass --force to replace the generated benchmark report.`);
        throw error;
      });
      await fs.rm(temporary, { force: true });
    }
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
  summary.output = target;
}
console.log(JSON.stringify(summary, null, 2));
if (!report.gatePassed) process.exitCode = 10;
