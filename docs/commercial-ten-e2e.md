# Commercial 10-Scenario E2E Gate

This gate is a deterministic, production-shaped rehearsal of the customer commercial lifecycle. It does not claim a live Lemon Squeezy payment, live webhook delivery, or live customer email.

## Scenarios

1. Pro purchase -> authenticated webhook -> signed license -> delivery -> local CLI verification.
2. Pro cannot cross the Enterprise entitlement boundary.
3. Enterprise purchase -> full entitlements -> strict release gate.
4. Enterprise + Protection Engine -> exact add-on entitlement -> signed defense proof.
5. Pro underpayment and overpayment are both rejected before Authority mutation.
6. Enterprise + Protection Engine underpayment/overpayment are rejected before Authority mutation.
7. Pro renewal charges only the monthly plan price and issues one new lease.
8. Enterprise + Protection Engine renewal does not re-charge the one-time add-on.
9. Exact webhook replay, concurrent renewal fulfillment, and license-delivery replay remain idempotent.
10. Wrong customer correlation is blocked; cancellation prevents later fulfillment and delivery.

## Commercial contract asserted

Pro = $99/month per repository.
Enterprise Shield = $499/month per repository (deferred, not on sale).
Protection Engine = withdrawn as a standalone add-on; not offered for purchase.
The Enterprise + Protection Engine paths (E2E-04, E2E-06, E2E-08) exercise frozen code paths only; neither offer is purchasable.

## Evidence

The dedicated suite is tests/commercial-ten-e2e.test.js.
The full repository suite must remain green after these scenarios.
Hosted GitHub Actions availability is tracked separately and is not replaced by local test evidence.