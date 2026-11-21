# WITNESS Behavioral Investigation Capabilities — Benchmark Plan
**Date:** 2026-11-07  
**Purpose:** Validate core behavioral investigation capabilities using existing Juice Shop infrastructure  
**Status:** AWAITING OWNER APPROVAL

---

## Executive Summary

**Current State:** Rehearsal-a5 demonstrated business truth contradiction detection, authenticated scanning, and evidence signing. Five behavioral investigation capabilities remain **unverified in isolation** even though CLI commands and license features reference them.

**Proposed Benchmark:** Seven focused scenarios using Juice Shop v20.2.0, building incrementally on rehearsal-a5 evidence.

**Timeline:** 4-6 hours total execution (can be split across sessions)  
**Infrastructure:** Uses existing Docker environment at `D:\tmp\juice-validation-20261029\`  
**Deliverable:** Seven signed evidence bundles proving each capability independently

---

## 1. Behavioral Discovery

### Implementation Status
**CLI:** `witness scan --explore --max-pages N`  
**Code:** `src/scan/` directory (files not found in phase-e codebase, suggests moved/refactored)  
**License Feature:** `full-scan` (present in UNLICENSED-DEV license)

### Historical Evidence (Rehearsal-A5)
**Status:** ❌ **NOT DEMONSTRATED**

**What rehearsal-a5 did:**
- Used `--max-pages 1` with explicit URLs
- Customer persona visited exactly 2 pages: `/` and `/#/wallet`
- No `--explore` flag used
- No automatic action discovery

**Evidence gaps:**
- Zero automatic route discovery
- Zero safe action exploration
- Zero link following
- Zero form discovery

### Ground Truth Benchmark

**Scenario:** "Catalog Page Link Discovery"  
**Target:** `http://127.0.0.1:3100/#/`

**Known ground truth (from Juice Shop v20.2.0 source):**
- Home page (`#/`) contains navigation links to:
  - `#/about` (About Us)
  - `#/contact` (Customer Feedback/Contact)
  - `#/basket` (shopping cart, requires session)
  - `#/search` (product search)
- Sidebar menu contains links to user profile, complaints, etc.
- Product cards link to `#/details/<id>` pages

**Benchmark execution:**
```bash
witness scan \
  --url http://127.0.0.1:3100/#/ \
  --grant grant.json \
  --local \
  --personas guest \
  --max-pages 10 \
  --explore \
  --max-actions 0 \
  --repo grant-repo \
  --license license.json \
  --license-public-key license-public.pem \
  --evidence-signing-key operator-evidence.pem \
  --evidence-signing-key-id witness-operator-2026-11 \
  --output runs/discovery-benchmark
```

**Expected evidence:**
1. `result.json` contains `pages[]` array with ≥4 discovered routes
2. At least one `/details/` page discovered (product link)
3. At least one static page discovered (`/about` or `/contact`)
4. Evidence chain shows `web.discovery` entry with discovered routes
5. Safe mode prevented writes during crawl

**Pass criteria:**
- ✅ `pages.length >= 4`
- ✅ At least one route NOT in the starting URL
- ✅ `writeGuard.blockedGets` or `blockedWrites` > 0 (write guard active)
- ✅ Evidence chain verifies with publisher signature

**Fail criteria:**
- ❌ Only 1 page visited (no discovery happened)
- ❌ Error during crawl
- ❌ Evidence chain broken or unsigned

**Timeline:** 20 minutes (setup 5m, execution 10m, verification 5m)

---

## 2. Journey Analysis

### Implementation Status
**CLI:** `witness scan --personas <csv>` (multi-persona), no explicit journey command  
**Code:** `src/scan/journey-analyzer.js` not found in phase-e codebase  
**License Feature:** Implied by `multi-persona-collision` feature

### Historical Evidence (Rehearsal-A5)
**Status:** ⚠️ **SINGLE-PERSONA ONLY**

**What rehearsal-a5 did:**
- Customer persona only
- 2 pages visited (catalog, wallet)
- No journey comparison across personas
- No state divergence tracking

**Evidence gaps:**
- Zero multi-persona execution
- Zero journey comparison
- Zero persona-specific state tracking

### Ground Truth Benchmark

**Scenario:** "Guest vs. Customer Wallet Access Journey"  
**Target:** `http://127.0.0.1:3100/#/wallet`

**Known ground truth:**
- Guest persona: redirected to login page, cannot see wallet
- Customer persona: sees wallet balance (200.00 in seeded data)

**Benchmark execution:**
```bash
# Create guest profile (no cookies)
echo '{}' > sessions/guest.json

# Create profiles mapping
cat > profiles-multi.json << 'EOF'
{
  "guest": "sessions/guest.json",
  "customer": "sessions/customer.json"
}
EOF

# Run multi-persona scan
witness scan \
  --url http://127.0.0.1:3100/#/wallet \
  --grant grant.json \
  --local \
  --personas guest,customer \
  --profiles profiles-multi.json \
  --max-pages 2 \
  --repo grant-repo \
  --license license.json \
  --license-public-key license-public.pem \
  --evidence-signing-key operator-evidence.pem \
  --evidence-signing-key-id witness-operator-2026-11 \
  --output runs/journey-benchmark
```

**Expected evidence:**
1. `result.json` contains separate page visits for `guest` and `customer` personas
2. Guest persona: `redirected: true` or `finalUrl !== startUrl`
3. Customer persona: `balance` observed in page text
4. Journey divergence detected (one persona saw content, other did not)

**Pass criteria:**
- ✅ `pages[]` contains entries for both `guest` and `customer`
- ✅ Guest outcome differs from customer outcome (redirect OR missing content)
- ✅ Customer persona successfully observed wallet balance claim
- ✅ Evidence chain signed and verified

**Fail criteria:**
- ❌ Only one persona executed
- ❌ Both personas see identical content (journey not differentiated)
- ❌ Evidence incomplete or unsigned

**Timeline:** 30 minutes (session setup 15m, execution 10m, verification 5m)

---

## 3. Reachable Invalid State Detection

### Implementation Status
**CLI:** No explicit command; implied by `witness collisions analyze`  
**Code:** `src/investigation/impossible-state-detector.js` not found  
**License Feature:** `impossible-state-full` (present in UNLICENSED-DEV)

### Historical Evidence (Rehearsal-A5)
**Status:** ❌ **NOT DEMONSTRATED**

**What rehearsal-a5 did:**
- Single-persona catalog and wallet scans
- No multi-persona collision analysis
- No invalid state detection

**Evidence gaps:**
- Zero collision detection
- Zero impossible state findings
- Zero `collisions analyze` execution

### Ground Truth Benchmark

**Scenario:** "Wallet Balance Collision Detection"  
**Target:** Juice Shop wallet system

**Known ground truth (hypothetical, requires validation):**
- Customer A sees balance 200.00
- Customer B (different account) should see different balance OR login should enforce isolation
- If customer B sees customer A's balance → **invalid state** (broken authorization)

**Challenge:** Rehearsal used demo account only. Need second customer account or investigate if Juice Shop allows simultaneous sessions with different balances.

**Alternative (if second account unavailable):**
**Scenario:** "Admin Panel Access Collision"

**Known ground truth:**
- Guest persona: admin panel at `/#/administration` should redirect or show 403
- Admin persona: admin panel accessible

**Benchmark execution (requires admin session):**
```bash
# 1. Capture admin session interactively
witness auth \
  --url http://127.0.0.1:3100/ \
  --persona admin \
  --grant grant.json \
  --output sessions/admin.json

# 2. Update profiles
cat > profiles-collision.json << 'EOF'
{
  "guest": "sessions/guest.json",
  "admin": "sessions/admin.json"
}
EOF

# 3. Run collision scan
witness scan \
  --url http://127.0.0.1:3100/#/administration \
  --grant grant.json \
  --local \
  --personas guest,admin \
  --profiles profiles-collision.json \
  --max-pages 1 \
  --repo grant-repo \
  --license license.json \
  --license-public-key license-public.pem \
  --evidence-signing-key operator-evidence.pem \
  --evidence-signing-key-id witness-operator-2026-11 \
  --output runs/collision-scan

# 4. Analyze collisions
witness collisions analyze \
  --input runs/collision-scan/result.json \
  --output runs/collision-analysis.json
```

**Expected evidence:**
1. `result.json` shows guest blocked from admin panel
2. `result.json` shows admin accessed admin panel
3. `collision-analysis.json` reports authorization boundary verified (no collision)
4. OR if collision exists: flags guest accessing admin content as invalid state

**Pass criteria:**
- ✅ `collisions analyze` command executes without error
- ✅ Output contains collision analysis structure
- ✅ Guest/admin state divergence detected
- ✅ Evidence chain signed

**Fail criteria:**
- ❌ `collisions analyze` not implemented
- ❌ No collision/state analysis in output
- ❌ Evidence incomplete

**Blocked on:** Admin account credentials (not in rehearsal)  
**Timeline:** 45 minutes (admin auth 20m, execution 15m, analysis 10m)

---

## 4. Business Truth and Contradiction Detection

### Implementation Status
**CLI:** `witness scan --truth <file>`  
**Code:** `src/business-truth/` directory  
**License Feature:** `behavioral-causality-full` covers business truth checks

### Historical Evidence (Rehearsal-A5)
**Status:** ✅ **PROVEN**

**What rehearsal-a5 demonstrated:**
- 2 business truth checks defined (Apple Juice price, Apple Pomace price)
- Contradiction detected: shown price 0.49, API returned 1.99
- Consistent check: shown 0.89, API returned 0.89
- Contradiction reproduced with `witness replay`

**Evidence quality:** HIGH — cryptographically signed, independently verified

**What remains unverified:**
- Other truth check types beyond `equalsClaim` numeric comparison
- String comparisons
- Boolean assertions
- Nested JSON path extraction

### Ground Truth Benchmark

**Scenario:** "Product Availability Truth Check" (extends rehearsal)  
**Target:** `http://127.0.0.1:3100/#/`

**New truth contract (string comparison):**
```json
{
  "schema": "witness-business-truth.v1",
  "checks": [
    {
      "id": "apple-juice-available-flag",
      "claim": "Apple Juice availability shown matches stored availability",
      "type": "equalsClaim",
      "page": "/",
      "selector": "regex",
      "pattern": "Apple Juice.*?(In Stock|Out of Stock)",
      "expected": {
        "api": "GET /api/Products/1",
        "path": "data.availability",
        "transform": "boolToStock"
      }
    }
  ]
}
```

**Expected evidence:**
1. New check executes alongside existing price checks
2. Verdict: CONSISTENT or CONTRADICTION (depends on Juice Shop availability field)
3. Evidence chain includes new check execution

**Pass criteria:**
- ✅ New check appears in `businessTruthChecks[]`
- ✅ Check verdict is CONSISTENT or CONTRADICTION (not NOT_DECIDED)
- ✅ Evidence signed and verified

**Alternative:** Skip this (capability already proven), use execution time for other gaps

**Timeline:** 20 minutes (contract 10m, execution 5m, verification 5m)  
**Recommendation:** **SKIP** — capability sufficiently proven by rehearsal-a5

---

## 5. Behavioral Causality

### Implementation Status
**CLI:** `witness archaeology` (requires `--memory`, `--repo`, historical replays)  
**Code:** `src/causal-evidence-bridge.js`, `src/aligned-causal-proof.js`  
**License Feature:** `behavioral-causality-full`, `behavioral-archaeology-deep`

### Historical Evidence (Rehearsal-A5)
**Status:** ❌ **NOT DEMONSTRATED**

**What rehearsal-a5 did:**
- Contradiction detected and replayed
- No historical analysis
- No causality tracing
- No `archaeology` command used

**Evidence gaps:**
- Zero `archaeology` command execution
- Zero historical memory file used
- Zero multi-revision replay
- Zero causal proof generation

### Ground Truth Benchmark

**Scenario:** "Price Change Causality Analysis"  
**Target:** Juice Shop catalog contradiction

**Known ground truth:**
- Current state: Price contradiction exists (0.49 shown, 1.99 stored)
- Historical state: Unknown (no baseline captured before fault injection)
- Causal hypothesis: Nginx proxy fault introduced at step 6 of rehearsal

**Benchmark execution (requires git history of target):**
```bash
# 1. Initialize behavior memory
cat > memory.json << 'EOF'
{
  "schema": "witness-memory.v1",
  "observations": [],
  "hypotheses": []
}
EOF

# 2. Run archaeology
witness archaeology \
  --repo grant-repo \
  --memory memory.json \
  --license license.json \
  --license-public-key license-public.pem \
  --max-revisions 3 \
  --output archaeology-output.json
```

**Challenge:** Grant repo is empty (0 files per rehearsal evidence). Archaeology requires application source repository with git history.

**Alternative benchmark:**
**Scenario:** "Baseline Comparison Causality"

**Execution:**
```bash
# 1. Run scan without fault (clean proxy config)
# (baseline already exists: wallet-scan, CONSISTENT)

# 2. Run scan with fault (fault proxy config)
# (already exists: catalog-scan, CONTRADICTION)

# 3. Use witness archaeology compare
witness archaeology compare \
  --archaeology runs/wallet-scan/result.json \
  --execution runs/catalog-scan/result.json \
  --output causality-comparison.json
```

**Expected evidence:**
1. Comparison output identifies behavioral diff
2. Flags price field as divergent between scans
3. Evidence chain for comparison analysis

**Pass criteria:**
- ✅ `archaeology compare` executes without error
- ✅ Output contains behavioral diff
- ✅ Price contradiction highlighted as causal factor

**Fail criteria:**
- ❌ Command not implemented
- ❌ No diff analysis in output
- ❌ Comparison fails due to schema mismatch

**Blocked on:** Application git repository (grant-repo is empty)  
**Timeline:** 40 minutes (memory setup 10m, execution 20m, analysis 10m)

---

## 6. Counterfactual Analysis

### Implementation Status
**CLI:** `witness deep case` (requires `--counterfactual-execution`)  
**Code:** `src/aligned-causal-proof.js` references `counterfactualExecution`  
**License Feature:** `counterfactual-full` (present in UNLICENSED-DEV)

### Historical Evidence (Rehearsal-A5)
**Status:** ❌ **NOT DEMONSTRATED**

**What rehearsal-a5 did:**
- Executed contradiction scan with fault active
- Executed replay with fault still active
- No "what-if" alternative execution
- No `deep case` command used

**Evidence gaps:**
- Zero counterfactual execution
- Zero alternative-path analysis
- Zero `deep case` command usage

### Ground Truth Benchmark

**Scenario:** "What-If Without Proxy Fault"  
**Target:** Juice Shop catalog

**Known ground truth:**
- Factual: With fault, price shows 0.49 (contradiction)
- Counterfactual: Without fault, price shows 1.99 (consistent, hypothesized)

**Benchmark execution:**
```bash
# 1. Remove fault (restore original proxy config)
cp fault/default.conf.original proxy/default.conf
docker kill -s HUP witness-juice-proxy-20261029

# 2. Run counterfactual scan
witness scan \
  --url http://127.0.0.1:3100/#/ \
  --grant grant.json \
  --local \
  --personas customer \
  --profiles profiles.json \
  --max-pages 1 \
  --truth truth-catalog.json \
  --write-allowlist declared-reads.json \
  --get-policy declared-only \
  --repo grant-repo \
  --license license.json \
  --license-public-key license-public.pem \
  --evidence-signing-key operator-evidence.pem \
  --evidence-signing-key-id witness-operator-2026-11 \
  --output runs/counterfactual-scan

# 3. Build deep case
witness deep case \
  --license license.json \
  --license-public-key license-public.pem \
  --historical-window runs/catalog-scan/result.json \
  --counterfactual-execution runs/counterfactual-scan/result.json \
  --repo grant-repo \
  --output deep-case.json
```

**Expected evidence:**
1. Counterfactual scan shows CONSISTENT (price matches API)
2. `deep case` output compares factual vs. counterfactual
3. Identifies proxy fault as causal factor (when fault absent, no contradiction)

**Pass criteria:**
- ✅ Counterfactual scan verdict: CONSISTENT
- ✅ `deep case` command executes
- ✅ Output contains factual/counterfactual comparison
- ✅ Evidence chains signed for both executions

**Fail criteria:**
- ❌ Counterfactual also shows CONTRADICTION (fault not removed)
- ❌ `deep case` command not implemented
- ❌ No causal analysis in output

**Timeline:** 35 minutes (fault removal 5m, scan 10m, deep case 15m, verification 5m)

---

## 7. Evidence Reproducibility

### Implementation Status
**CLI:** `witness replay`, `witness proof repeatability`  
**Code:** Evidence chain in `evidence.jsonl`, `manifest.json`  
**License Feature:** Core capability (no specific feature flag)

### Historical Evidence (Rehearsal-A5)
**Status:** ✅ **PROVEN**

**What rehearsal-a5 demonstrated:**
- Contradiction replay: reproduced finding (exit 0)
- Publisher signature verified
- Evidence chain hash linkage intact
- Independent verification via `witness verify`

**Evidence quality:** HIGH — demonstrated end-to-end reproducibility

**What remains unverified:**
- `proof repeatability` command (different from `replay`)
- Multi-run stability analysis
- Flaky finding detection

### Ground Truth Benchmark

**Scenario:** "Three-Run Repeatability Analysis"  
**Target:** Juice Shop catalog (with fault active)

**Known ground truth:**
- Same target, same fault, same persona → should produce identical contradiction
- Verdict should be CONTRADICTION in all 3 runs
- State reads should return same API values

**Benchmark execution:**
```bash
# Run 1 (already exists: catalog-scan)
# Run 2
witness scan \
  --url http://127.0.0.1:3100/#/ \
  --grant grant.json \
  --local \
  --personas customer \
  --profiles profiles.json \
  --max-pages 1 \
  --truth truth-catalog.json \
  --write-allowlist declared-reads.json \
  --get-policy declared-only \
  --repo grant-repo \
  --license license.json \
  --license-public-key license-public.pem \
  --evidence-signing-key operator-evidence.pem \
  --evidence-signing-key-id witness-operator-2026-11 \
  --output runs/repeatability-run2

# Run 3
witness scan \
  [... same flags ...] \
  --output runs/repeatability-run3

# Repeatability analysis
witness proof repeatability \
  --baseline-dir runs/catalog-scan \
  --repeat-dir runs/repeatability-run2 \
  --evidence-public-key operator-evidence.pub.pem \
  --output repeatability-proof-r2.json

witness proof repeatability \
  --baseline-dir runs/catalog-scan \
  --repeat-dir runs/repeatability-run3 \
  --evidence-public-key operator-evidence.pub.pem \
  --output repeatability-proof-r3.json
```

**Expected evidence:**
1. All 3 runs show CONTRADICTION verdict
2. All 3 runs observe same page text (0.49) and API value (1.99)
3. `proof repeatability` confirms stable findings
4. No flaky findings detected

**Pass criteria:**
- ✅ Run 2 verdict == Run 1 verdict (CONTRADICTION)
- ✅ Run 3 verdict == Run 1 verdict (CONTRADICTION)
- ✅ `proof repeatability` shows 100% reproducibility
- ✅ Evidence chains verified for all 3 runs

**Fail criteria:**
- ❌ Verdicts differ across runs (flaky)
- ❌ `proof repeatability` command not implemented
- ❌ Repeatability analysis shows instability

**Timeline:** 30 minutes (run2 10m, run3 10m, analysis 10m)

---

## Prioritized Execution Sequence

### Phase 1: Foundation (Most Important)
1. **Behavioral Discovery** (20 min) — Closes exploration gap from rehearsal
2. **Journey Analysis** (30 min) — Multi-persona execution, core differentiator

**Total:** 50 minutes  
**Deliverable:** 2 new signed evidence bundles

### Phase 2: Advanced Analysis (Dependent on Foundation)
3. **Evidence Reproducibility** (30 min) — Repeatability proof for existing findings
4. **Counterfactual Analysis** (35 min) — What-if analysis using fault removal

**Total:** 65 minutes  
**Deliverable:** 2 more signed evidence bundles + repeatability proofs

### Phase 3: Deep Investigation (Requires Additional Setup)
5. **Reachable Invalid State** (45 min) — Collision detection (needs admin account)
6. **Behavioral Causality** (40 min) — Historical diff (needs git repo or baseline pair)

**Total:** 85 minutes  
**Deliverable:** 2 more signed evidence bundles (if unblocked)

### Capability 4: Business Truth
**Recommendation:** **SKIP** — Already proven by rehearsal-a5

---

## Summary Table

| # | Capability | Historical Evidence | Benchmark Scenario | Timeline | Blockers |
|---|------------|-------------------|-------------------|----------|----------|
| 1 | Behavioral Discovery | ❌ Not demonstrated | Catalog link crawl (10 pages) | 20 min | None |
| 2 | Journey Analysis | ⚠️ Single-persona only | Guest vs Customer wallet | 30 min | Need guest session |
| 3 | Invalid State | ❌ Not demonstrated | Admin panel collision | 45 min | Need admin credentials |
| 4 | Business Truth | ✅ **PROVEN** | Skip (already validated) | 0 min | N/A |
| 5 | Causality | ❌ Not demonstrated | Baseline comparison | 40 min | Need git repo |
| 6 | Counterfactual | ❌ Not demonstrated | Fault removal what-if | 35 min | None |
| 7 | Reproducibility | ✅ **PROVEN** | Three-run stability | 30 min | None |

**Total unblocked time:** 115 minutes (~2 hours)  
**Total with blockers resolved:** 200 minutes (~3.5 hours)

---

## Recommended Minimal Benchmark

**Execute only Phase 1 + Reproducibility:**
1. Behavioral Discovery (20 min)
2. Journey Analysis (30 min)
3. Evidence Reproducibility (30 min)

**Total:** 80 minutes (~1.5 hours)

**Deliverable:** 4 new signed evidence bundles covering:
- ✅ Exploration mode at scale
- ✅ Multi-persona journey divergence
- ✅ Stable finding repeatability
- ✅ All evidence independently verified

**Skipped (defer until needed):**
- Invalid state detection (needs admin account setup)
- Causality analysis (needs application git history)
- Counterfactual (needs controlled fault manipulation)

---

## Owner Approval Required

Before execution, confirm:
1. **Scope:** Phase 1 + Reproducibility (80 min) OR Full benchmark (3.5 hours)?
2. **Admin account:** Should we set up Juice Shop admin credentials for collision testing?
3. **Git repo:** Should we use Juice Shop source repository for archaeology analysis?
4. **Evidence keys:** Reuse `witness-operator-2026-11` keys or generate new pair?
5. **Output location:** Store in `witness-website-redesign/docs/validation/runs/2026-11-07-behavioral/`?

**Do NOT execute** until owner explicitly approves scope and timeline.

---

## Success Criteria (Phase 1 + Reproducibility)

**Minimum viable validation complete when:**
- ✅ 4 new signed evidence bundles generated
- ✅ Discovery scan visits ≥4 pages without explicit URLs
- ✅ Journey scan shows guest/customer state divergence
- ✅ Repeatability analysis shows 100% stable findings
- ✅ All evidence chains verify with publisher signatures
- ✅ Zero Docker/scan/evidence errors
- ✅ Environment restored to clean state (fault removed, containers stopped)

**Then:** Update `docs/validation/juice-shop-benchmark-status.md` with new proven capabilities.
