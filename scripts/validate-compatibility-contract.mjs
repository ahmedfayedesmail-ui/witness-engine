import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateCompatibilityMatrix} from '../src/compatibility-contract.js';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const file = path.join(ROOT, 'docs', 'compatibility-matrix.v1.json');
const matrix = JSON.parse(await fs.readFile(file, 'utf8'));
const result = validateCompatibilityMatrix(matrix);
console.log(JSON.stringify({schema: matrix.schema, ...result, file}, null, 2));
