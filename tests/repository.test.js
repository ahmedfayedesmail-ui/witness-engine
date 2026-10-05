import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { inspectRepository, inferArchitectureEvidence } from '../src/repository.js';
import { fileURLToPath } from 'node:url';
import { classifyAction, selectSafeActions } from '../src/exploration.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('repository inspector recognizes role and backend surfaces', async () => {
  const result = await inspectRepository(projectRoot);
  assert.equal(result.schema, 'witness-repository.v1');
  assert.ok(result.scannedFiles > 0);
  assert.ok(result.roles.includes('admin') || result.roles.includes('customer'));
  assert.ok(Array.isArray(result.states));
  assert.ok(Array.isArray(result.candidateActions));
});

test('safe action classifier blocks destructive intent', () => {
  assert.equal(classifyAction('Delete account'), 'blocked-destructive');
  assert.equal(classifyAction('Open menu'), 'safe-candidate');
  assert.equal(classifyAction('Product details', 'a'), 'link-navigation');
});

test('safe action selection is bounded', () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ index: i, tag: 'a', text: `Page ${i}`, aria: '', href: `/p${i}` }));
  assert.equal(selectSafeActions(items, 5).length, 5);
});

test('architecture evidence infers Angular and Express only from explicit manifest signals', () => {
  const evidence = inferArchitectureEvidence({
    dependencies: {
      '@angular/core': '20.0.0',
      '@angular/cli': '20.0.0',
      express: '5.1.0'
    },
    engines: {node: '>=24'}
  });
  assert.equal(evidence.frontendArchitecture.status, 'INFERRED');
  assert.equal(evidence.frontendArchitecture.value, 'Angular');
  assert.equal(evidence.backendArchitecture.value, 'Express');
  assert.equal(evidence.runtime.status, 'OBSERVED');
  assert.equal(evidence.runtime.value, 'Node.js');
  assert.match(evidence.backendArchitecture.signals[0], /package\.json dependency express/);
});

test('architecture evidence infers React/NestJS and PostgreSQL from explicit signals', () => {
  const evidence = inferArchitectureEvidence({
    dependencies: {
      react: '19.0.0',
      '@nestjs/core': '11.0.0',
      pg: '8.16.0'
    },
    workspaces: ['apps/*']
  });
  assert.equal(evidence.frontendArchitecture.value, 'React');
  assert.equal(evidence.backendArchitecture.value, 'NestJS');
  assert.deepEqual(evidence.dataLayer.value, ['PostgreSQL']);
  assert.equal(evidence.repositoryShape.value, 'npm/yarn/pnpm workspaces');
});

test('architecture evidence remains UNKNOWN when repository manifest provides no technical signal', () => {
  const evidence = inferArchitectureEvidence(null);
  assert.equal(evidence.frontendArchitecture.status, 'UNKNOWN');
  assert.equal(evidence.backendArchitecture.status, 'UNKNOWN');
  assert.equal(evidence.runtime.status, 'UNKNOWN');
  assert.equal(evidence.dataLayer.status, 'UNKNOWN');
  assert.equal(evidence.repositoryShape.status, 'UNKNOWN');
});
