# Critical Workflow Proof — Execution Contract

A critical workflow definition may include an optional safe action hint and expected destination in addition to route, persona and expected state. It may also declare a generic postcondition such as `expectedOutcome: { type: 'dialog', text: 'Details', match: 'contains' }` when a successful interaction opens a dialog without changing the URL.

Example:

```json
{
  "id": "open-shop",
  "persona": "guest",
  "route": "/",
  "action": {
    "text": "Categories",
    "match": "contains",
    "kind": "link-navigation"
  },
  "expectedDestination": "/#shop",
  "expectedDestinationMode": "exact",
  "expectedStates": ["auth-required"]
}
```

The action hint is advisory for bounded safe-action prioritization. It does not authorize destructive actions and does not alter the target application.

The resulting critical-workflow proof is only PASS when the configured route, configured safe action, expected destination (when supplied), configured postcondition (when supplied), and expected state evidence are observed.

For dialog postconditions, browser snapshots record visible semantic dialogs (`role="dialog"`, `role="alertdialog"`, open native dialogs, and `aria-modal="true"`) with bounded accessible labels and text. Evaluation checks the configured text against those observations; it does not assume that every successful interaction changes the route. If a configured action was not present in the observed action inventory, the proof reports `actionAvailability.status = NOT_INVENTORIED` so missing target prerequisites can be distinguished from a transition that was actually observed. This diagnostic is evidence, not permission to skip the fail-closed workflow assertion.

## Publisher authentication

Customer-facing critical workflow proofs require publisher-authenticated evidence. The scan may receive an operator-side Ed25519 evidence signing key through:

- `--evidence-signing-key`
- `--evidence-signing-key-id`

The workflow proof command uses explicit:

- `--evidence-public-key`
- `--evidence-signing-key`
- `--evidence-signing-key-id`

The signing key belongs to the WITNESS operating environment, not the customer application. It must never be committed, uploaded as customer evidence, or exposed in logs.

An unsigned evidence bundle can still be structurally complete, but WITNESS must fail closed when asked to produce an authenticated customer-facing workflow proof from it.
