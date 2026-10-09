import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyAuthorityDatabaseForPreflight } from '../services/billing/authority-preflight.js';

test('preflight reports the same schema and DB posture contract used by live billing', async () => {
  let schemaCalls = 0;
  let postureCalls = 0;
  const pool = {query(){}};
  const result = await verifyAuthorityDatabaseForPreflight({
    pool,
    expectedRole: 'witness_authority',
    schemaCheck: async (receivedPool) => {
      schemaCalls += 1;
      assert.equal(receivedPool, pool);
      return {
        valid: true,
        required: ['a', 'b'],
        present: ['a', 'b'],
        missing: []
      };
    },
    postureCheck: async (receivedPool, options) => {
      postureCalls += 1;
      assert.equal(receivedPool, pool);
      assert.deepEqual(options, {expectedRole: 'witness_authority'});
      return {
        valid: true,
        expectedRole: 'witness_authority',
        expectedRoleExists: true,
        currentUser: 'witness_authority',
        currentRole: 'witness_authority',
        currentUserBypassRls: true,
        identityMatch: true,
        defaultTableSequencePrivilegesValid: true,
        defaultTableSequencePrivilegeFindings: []
      };
    }
  });

  assert.equal(schemaCalls, 1);
  assert.equal(postureCalls, 1);
  assert.deepEqual(result, {
    reachable: true,
    schema: {
      valid: true,
      required: ['a', 'b'],
      present: ['a', 'b'],
      missing: []
    },
    posture: {
      valid: true,
      expectedRole: 'witness_authority',
      expectedRoleExists: true,
      currentUser: 'witness_authority',
      currentRole: 'witness_authority',
      currentUserBypassRls: true,
      identityMatch: true,
      defaultTableSequencePrivilegesValid: true,
      defaultTableSequencePrivilegeFindings: []
    }
  });
});

test('preflight fails closed when the shared DB posture gate rejects an unsafe database', async () => {
  const error = Object.assign(new Error('unsafe Authority database'), {
    code: 'AUTHORITY_DB_POSTURE_UNSAFE'
  });

  await assert.rejects(
    verifyAuthorityDatabaseForPreflight({
      pool: {query(){}},
      expectedRole: 'witness_authority',
      schemaCheck: async () => ({
        valid: true,
        required: ['a'],
        present: ['a'],
        missing: []
      }),
      postureCheck: async () => { throw error; }
    }),
    received => received === error
  );
});
