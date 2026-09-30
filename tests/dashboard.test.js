import test from 'node:test';
import assert from 'node:assert/strict';
import { startDashboard } from '../src/dashboard.js';

test('control plane serves dashboard and health endpoint',async()=>{
  const {server,url}=await startDashboard({host:'127.0.0.1',port:0});
  const port=server.address().port;
  const health=await fetch(`http://127.0.0.1:${port}/api/health`).then(r=>r.json());
  assert.equal(health.ok,true); assert.equal(health.product,'WITNESS');
  const page=await fetch(`http://127.0.0.1:${port}/`).then(r=>r.text());
  assert.match(page,/WITNESS Control Plane/);
  server.close();
});
