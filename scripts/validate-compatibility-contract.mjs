import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateCompatibilityInputs} from '../src/compatibility-contract.js';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const matrixFile = path.join(ROOT, 'docs', 'compatibility-matrix.v1.json');
const evidenceFile = path.join(ROOT, 'docs', 'compatibility-evidence', 'frameworks-v1.json');
const matrix = JSON.parse(await fs.readFile(matrixFile, 'utf8'));
const evidence = JSON.parse(await fs.readFile(evidenceFile, 'utf8'));
const result = validateCompatibilityInputs(matrix,evidence);
console.log(JSON.stringify({schema: matrix.schema, ...result, matrixFile, evidenceFile}, null, 2));
