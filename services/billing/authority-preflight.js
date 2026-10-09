import { assertLivePersistenceSchema } from '../license-authority/schema-contract.js';
import { assertAuthorityDatabasePosture } from '../license-authority/db-posture.js';

export async function verifyAuthorityDatabaseForPreflight({
  pool,
  expectedRole,
  schemaCheck = assertLivePersistenceSchema,
  postureCheck = assertAuthorityDatabasePosture
} = {}) {
  const schema = await schemaCheck(pool);
  const posture = await postureCheck(pool, {expectedRole});

  return Object.freeze({
    reachable: true,
    schema: {
      valid: schema.valid,
      required: [...(schema.required || [])],
      present: [...(schema.present || [])],
      missing: [...(schema.missing || [])]
    },
    posture: {
      valid: posture.valid,
      expectedRole: posture.expectedRole,
      expectedRoleExists: posture.expectedRoleExists,
      currentUser: posture.currentUser,
      currentRole: posture.currentRole,
      currentUserBypassRls: posture.currentUserBypassRls,
      identityMatch: posture.identityMatch,
      defaultTableSequencePrivilegesValid: posture.defaultTableSequencePrivilegesValid,
      defaultTableSequencePrivilegeFindings: [...(posture.defaultTableSequencePrivilegeFindings || [])]
    }
  });
}
