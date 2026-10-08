import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChromiumHostResolverRules, chromiumDnsLaunchArgs } from '../src/browser-dns.js';

test('Chromium resolver rules pin an authorized public hostname to its resolved address', async () => {
  const rules=await buildChromiumHostResolverRules(
    ['https://api.example.test/'],
    {lookup:async()=>[{address:'93.184.216.34',family:4}]}
  );
  assert.equal(rules,'MAP api.example.test 93.184.216.34');
  assert.deepEqual(
    chromiumDnsLaunchArgs(rules),
    [
      '--host-resolver-rules=MAP api.example.test 93.184.216.34',
      '--host-resolver-retry-attempts=0'
    ]
  );
});

test('Chromium resolver rules format IPv6 addresses without changing the URL hostname', async () => {
  const rules=await buildChromiumHostResolverRules(
    ['https://v6.example.test/'],
    {lookup:async()=>[{address:'2001:db8::42',family:6}]}
  );
  assert.equal(rules,'MAP v6.example.test [2001:db8::42]');
});

test('Chromium resolver pinning fails closed on restricted addresses for public targets', async () => {
  await assert.rejects(
    buildChromiumHostResolverRules(
      ['https://public.example.test/'],
      {lookup:async()=>[{address:'127.0.0.1',family:4}]}
    ),
    /BROWSER_DNS_PRIVATE_ADDRESS/
  );
});

test('Chromium resolver pinning fails closed when DNS is unavailable', async () => {
  await assert.rejects(
    buildChromiumHostResolverRules(
      ['https://public.example.test/'],
      {lookup:async()=>{throw new Error('resolver unavailable');}}
    ),
    /BROWSER_DNS_RESOLUTION_FAILED/
  );
});
