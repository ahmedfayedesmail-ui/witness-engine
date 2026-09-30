import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBehaviorGraph } from '../src/graph.js';

test('behavior graph turns scanned pages into routes and actions', () => {
  const graph = buildBehaviorGraph([{ url:'https://x.test/', title:'Home', links:[{url:'https://x.test/shop',text:'Shop'}], forms:[{index:0,action:'/login'}], buttons:[{index:0,label:'Continue'}] }]);
  assert.ok(graph.nodes.some(x => x.id === 'route:https://x.test/'));
  assert.ok(graph.nodes.some(x => x.kind === 'form'));
  assert.ok(graph.nodes.some(x => x.kind === 'action'));
});
