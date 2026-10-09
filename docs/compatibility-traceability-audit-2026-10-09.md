# Compatibility Evidence Traceability Audit — 2026-10-09

**Status:** Preliminary read-only audit; no matrix statuses or source code changed.  
**Code baseline:** PR #207 exact head `01cb6f5b8a510d3765fd39b5ea8ec804f773e676`.  
**Matrix blob:** `63b36b197061611c6edb9724eee2b2d17f277794`.  
**Evidence registry blob:** `58d083164d22eb78336308952eb24c9a65243ac9`.

## 1. Findings

WITNESS already has a compatibility envelope and an evidence registry. This is not a blank-slate situation. The audit must preserve valid existing evidence and make its provenance more directly verifiable.

### Matrix and evidence registry structure

- `docs/compatibility-matrix.v1.json` has 47 categories.
- `docs/compatibility-evidence/frameworks-v1.json` has 47 target records.
- Matrix statuses: 35 `measured`, 6 `measured-existing-ci`, 1 `contract-measured`, 1 `measured-eol`, 2 `boundary-only`, and 2 `unsupported-by-web-scanner`.
- The evidence registry statuses are 28 `PASS`, 18 `EVIDENCE-REGISTERED`, and 1 `MEASURED-EOL`.
- All 42 claimable matrix categories (measured + measured-existing-ci + contract-measured) have a same-ID registry row, satisfying the current validator's ID/status check.
- The registry contains four extra exact-version child cases: React 18 + Vite 7, React 19 + Vite 8, Next.js 15 + React 19, and Next.js 16 + React 19. These can support the higher-level React/Next/Vite matrix rows, but the current validator does not validate the declared parent-to-child links or whether all referenced child IDs exist.
- The four category IDs without registry rows are the intentionally non-claimable boundary/unsupported entries: `oauth-sso-mfa`, `captcha-human-step`, `native-mobile-app`, and `native-desktop-app`. The current validator intentionally checks registry presence only for claimable statuses; preserve this distinction.

### Current validator gap

`src/compatibility-contract.js::validateCompatibilityEvidence` checks that each claimable category has a same-ID target record and that the record has a truthy status other than `FAIL`. It does **not** currently require or validate any of the following:
- a WITNESS source commit / build identity;
- a target repository commit or exact runtime/framework version where applicable;
- an execution/run ID and reproducible command/configuration;
- an evidence/manifest/log SHA-256 or immutable artifact reference;
- a working CI run/job/artifact locator for existing-CI claims;
- consistency between the matrix category's `evidence` identifier and the registry's evidence record;
- completeness of `cases` references for grouped version-matrix entries.

This is a provenance-strength gap, not proof that the underlying historical tests never ran. Do not claim every measured category is invalid; trace each one before changing a status.

### Seven broad runtime records need stronger direct provenance

These registry rows say `PASS` and include summary metrics, but the inspected records do not include a WITNESS commit, run ID, or evidence digest:
- `react-runtime`
- `angular-runtime`
- `vue-runtime`
- `nextjs-runtime`
- `nest-runtime`
- `node-runtime`
- `api-only-runtime`

The evidence registry also has useful exact-version/certificate records with stronger provenance (including case/run IDs and evidence digests for the React/Next exact-version matrix, WebRTC, SSO OIDC/SAML, distributed/event-driven traces, Rails, ASP.NET Core, Spring Boot, Django, monorepo, reverse-proxy/CSP and other synthetic cases). Keep these records and use them as the first recovery path. Where a higher-level row is only a summary of lower-level cases, make that relationship explicit rather than pretending the summary has its own independent run.

### Existing CI evidence was captured on current source heads

**Run #917** — CI on `01cb6f5b8a510d3765fd39b5ea8ec804f773e676`, SUCCESS 9/9 jobs. Its Compatibility Matrix job passed, uploaded artifact ID `11643435098` (`witness-compatibility-matrix`), artifact ZIP SHA-256 `6445203aad59402542c5e3a4477cc1cfdffde0117b82a78bb3b7099bff166f6f`. [Run #917 / artifact](https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37984655580/artifacts/11643435098).

**Run #918** — CI on PR #134 head `07c7444a07905dbe2769f268166a26d1dbee6286`, SUCCESS 8/8 jobs. Its Compatibility Matrix job passed and uploaded artifact ID `11642919528`; artifact ZIP SHA-256 `d5e105b6c52f235c538e0e1809a4dd5c7ea071a3ec78c2825f47c753b82aa3e6`. [Run #918 / artifact](https://github.com/ahmedfayedesmail-ui/witness-engine/actions/runs/37986886478/artifacts/11642919528).

The runner performs 11 compatibility checks over the compatibility lab and compares two semantic scan results. These two green CI executions prove that this runner succeeded on their respective exact heads; they do not independently certify all 47 matrix categories. The artifact ZIP hashes above identify uploaded archives, not the internal report's semantic digest.

## 2. Recommended correction

Add a stricter, versioned evidence contract and validator tests before using the matrix as a machine-enforced support claim.

A claimable matrix category should resolve to one of:

1. **Direct measured certificate:** exact WITNESS revision, target/runtime/version, execution ID, test/certificate identity, result summary, and evidence/manifest/log digest or immutable artifact locator.
2. **Existing CI proof:** workflow run ID and exact source SHA, named job/test, artifact ID/digest when emitted, plus a declared scope.
3. **Grouped certificate:** explicit list of child case IDs; validator proves every child exists, is successful, has the necessary provenance, and the parent claim does not exceed its children's versions/configurations.
4. **Contract-measured boundary:** the exact contract test and evidence, with wording that does not imply full runtime/application certification.

Boundary-only, EOL and unsupported records remain distinct and non-claimable for stronger capabilities. Do not silently promote them.

## 3. Required regression cases for the future validator change

- Reject a measured PASS record with no evidence locator/digest or approved CI locator.
- Reject a missing/unknown WITNESS SHA, malformed digest, or inconsistent source SHA when the evidence format requires it.
- Reject a grouped matrix category with missing child IDs or child failures.
- Reject a category/registry evidence-identifier mismatch unless an explicit mapping/alias is declared.
- Accept current valid direct certificates, exact-version grouped evidence, and properly scoped CI-backed categories.
- Keep boundary-only, measured-EOL, and unsupported categories non-claimable.
- Keep the existing 47-category matrix validation, uniqueness checks, and universal-compatibility rejection behavior.
- Verify deterministic normalized validator output and negative cases repeatedly; do not weaken checks just to make the current file pass.

## 4. Change boundary and next step

This audit is documentation only. Do not edit the matrix status fields or evidence records in bulk until the target evidence is traced. Preserve the existing CI artifacts and do not rerun successful historical target scans to recreate evidence.

Next: implement the evidence-contract validator only after choosing a coherent source parent for the open security stack; run the validator against the current registry, reconcile each finding explicitly, and obtain exact-head CI. Then return to the Adaptive Control Loop v1 implementation described in `docs/adaptive-control-loop-v1-design.md`. This sequence protects the core product ambition: a reusable adaptive engine whose claims stay grounded in durable, verifiable evidence.
