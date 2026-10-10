# Controlled Real-World Corpus: OWASP Juice Shop

The first non-Velora corpus target is OWASP Juice Shop, deployed locally inside a WITNESS-controlled CI runner.

The target is pinned to `v20.2.0` at commit `5658473cf8814459bf89000ce373b20ed0b4eb37` and never uses the public demo. The official OWASP project describes Juice Shop as a deliberately insecure application that can serve as a guinea pig for security tools, while the public demo is described as a deployment-test/sneak-peek instance and explicitly should not be used for one's own hacking. The lab therefore clones the source and runs an isolated local instance.

## What this proves

This run exercises a materially different architecture from Velora:

- Angular frontend;
- Node.js / Express backend;
- stateful application;
- REST API surfaces;
- repository inspection;
- local authorization;
- one bounded critical workflow.

The evidence remains product validation. It does not establish customer ROI, universal compatibility, or permission to test the public Juice Shop demo.

## Execution

The manual workflow is:

`workflow_dispatch → clone pinned target → npm install → local target → explicit local authorization → proof intake → witness proof execute → evidence verification → artifact upload`

The target-bound ephemeral WITNESS license is created from the cloned target repository itself so the existing repository-bound licensing contract remains intact.

No credentials are created or persisted. No exploitation challenges are executed. Destructive behavior remains denied by the existing safety policy.

## Result handling

The workflow requires publisher-authenticated evidence for the execution record and verifies the resulting bundle before registration.

The workflow uploads:

- Application Card;
- Proof Engagement;
- Critical Workflow artifact;
- execution evidence bundle;
- `witness-real-world-execution.v1.json`.

A later second run can use its first run id as repeat linkage. Customer value remains unclaimed until actual customer-supplied evidence exists.

## Docker preflight and recovery

The controlled proof must not start the target until the runner has demonstrated that its actual Docker build path works. The preflight is intentionally bounded and fail-closed:

1. Verify Docker client/server availability with `docker version`.
2. Verify the Docker container-list API with `docker ps -a`.
3. Build a disposable `FROM scratch` image using the same Docker CLI/build path as the proof executor.
4. Remove the scratch image and temporary build context through an exit trap.

Do not replace these checks with unbounded Docker diagnostics such as `docker info` or `docker system df`: on some Docker Desktop/WSL states, the daemon may respond to version/container-list/build requests while those diagnostics hang. Do not bypass a failed build preflight, start Juice Shop anyway, or interpret a preflight failure as evidence about WITNESS behavior. Restore and verify the local engine first, then retry the controlled proof on the updated workflow revision.

The proof remains fail-closed: a health-check command that fails or exceeds its time limit blocks executor-image construction and target startup. Scratch-image cleanup is best effort with a strict timeout; the temporary context is always removed.
