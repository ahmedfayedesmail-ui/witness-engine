import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSeededRoutes } from '../src/scanner.js';

test('focused scan preserves the exact start route',()=>{
  const url='https://velora.test/';
  const routes=buildSeededRoutes({
    url,
    repository:{routes:['/','/shop','/seller','/admin']},
    mode:'focus',
    focus:'seller',
    discoveredRoutes:[
      'https://velora.test/',
      'https://velora.test/shop',
      'https://velora.test/seller',
      'https://velora.test/admin'
    ]
  });

  assert.ok(routes.includes(url));
  assert.ok(routes.includes('https://velora.test/seller'));
  assert.ok(!routes.includes('https://velora.test/admin'));
  assert.ok(!routes.includes('https://velora.test/shop'));
});
