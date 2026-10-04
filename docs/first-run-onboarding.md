# First-Run Onboarding

`witness onboarding` is a deterministic preflight for a customer's first useful WITNESS run.

It checks the local runtime, repository, and optional target reachability and then prints the exact next authorization command.

The command is intentionally **not** a permission bypass. A successful onboarding assessment never creates authorization automatically and never turns URL reachability into permission.

## Example

```bash
witness onboarding --url https://staging.example --repo .
```

For a local/private target:

```bash
witness onboarding --url http://127.0.0.1:4173 --repo . --local
```

The output schema is `witness-first-run-onboarding.v1`.

A ready result means the local prerequisites and bounded target probe are ready; a valid authorization grant is still required before `witness scan`.
