import crypto from 'node:crypto';
import fs from 'node:fs/promises';

import { normalizeCriticalWorkflows } from '../src/regression-memory.js';
import { verifyCriticalWorkflowsArtifact } from '../src/proof-intake.js';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

function fingerprint(value) {
  return crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

const file = process.argv[2];
if (!file) {
  throw new Error('Usage: configure-juice-shop-critical-workflow.mjs <witness-critical-workflows.v1.json>');
}

const original = JSON.parse(await fs.readFile(file, 'utf8'));
if (!verifyCriticalWorkflowsArtifact(original)) {
  throw new Error('Refusing to replace an invalid or tampered critical-workflow artifact.');
}
if (!Array.isArray(original.workflows) || original.workflows.length !== 1) {
  throw new Error('Expected exactly one intake workflow before adding the measured journey.');
}

const intake = original.workflows[0];
const configured = {
  ...intake,
  label: 'Juice Shop storefront to Apple Juice product detail',
  steps: [
    {
      id: 'storefront',
      label: 'Observe the storefront',
      persona: 'guest',
      route: '/#/',
      routeMode: 'exact',
      expectedStates: []
    },
    {
      id: 'open-apple-juice',
      label: 'Open Apple Juice product details',
      persona: 'guest',
      route: '/#/',
      routeMode: 'exact',
      expectedStates: [],
      action: {text: 'Apple Juice', match: 'contains'},
      expectedDestination: '/#/product/1',
      expectedDestinationMode: 'exact'
    },
    {
      id: 'observe-apple-juice',
      label: 'Observe the Apple Juice product page',
      persona: 'guest',
      route: '/#/product/1',
      routeMode: 'exact',
      expectedStates: []
    }
  ]
};

const unsigned = {
  schema: original.schema,
  version: original.version,
  workflows: normalizeCriticalWorkflows([configured])
};
const artifact = {...unsigned, fingerprint: fingerprint(unsigned)};
if (!verifyCriticalWorkflowsArtifact(artifact)) {
  throw new Error('Configured critical-workflow artifact failed its own schema/fingerprint verification.');
}

await fs.writeFile(file, JSON.stringify(artifact, null, 2) + String.fromCharCode(10), {mode: 0o644});
console.log(JSON.stringify({
  schema: artifact.schema,
  fingerprint: artifact.fingerprint,
  workflowId: artifact.workflows[0].id,
  stepIds: artifact.workflows[0].steps.map(step => step.id),
  expectedDestination: artifact.workflows[0].steps[1].expectedDestination,
  integrityVerified: true
}, null, 2));
