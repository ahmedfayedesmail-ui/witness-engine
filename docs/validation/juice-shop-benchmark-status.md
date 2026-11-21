# OWASP Juice Shop Validation — Current Status & Next Steps
**Created:** 2026-11-07  
**Context:** Website redesign session, assessing validation capabilities

## Executive Summary

WITNESS has **already completed successful real-world validation against OWASP Juice Shop v20.2.0**. The rehearsal-a5 execution (2026-10-30) demonstrated:

1. ✅ **Signed-in persona scanning** (customer role with JWT auth)
2. ✅ **Business truth contradiction detection** (catalog price mismatch)
3. ✅ **Contradiction replay and reproduction** (confirmed finding)
4. ✅ **Signed evidence chains** (Ed25519 publisher signature)
5. ✅ **Generated claim verification reports** (Markdown format)
6. ✅ **Safe mode with write guard** (13 undeclared reads blocked)

**Result:** 2 checks, 1 CONTRADICTION (Apple Juice price), 1 CONSISTENT (wallet balance), evidence independently verified.

---

## What Already Exists

### 1. Controlled Validation Environment
**Location:** `D:\tmp\juice-validation-20261029\` (referenced in rehearsal logs)

- Docker-based OWASP Juice Shop v20.2.0 deployment
- Nginx reverse proxy at `127.0.0.1:3100` (isolation verified)
- Controlled fault injection capability (proxy config manipulation)
- SQLite state capture before/after scans

### 2. Completed Rehearsal-A5 (October 30, 2026)
**Location:** `D:\witness-workspace\pilot-launch-20261029\rehearsal-a5\`

**Execution artifacts:**
- `catalog-scan/` — scan bundle with signed evidence chain
- `catalog-replay/` — reproduction run confirming contradiction
- `wallet-scan/` — authenticated wallet balance check
- `report-catalog.md` — claim verification report (62 lines)
- `report-wallet.md` — authenticated claim report (53 lines)
- `sessions/customer.json` — saved JWT session (now deleted per security protocol)

**Key findings:**
```
Check: apple-juice-price-shown-is-stored
Persona: customer
Verdict: CONTRADICTION
- Page showed: "Apple Juice (1000ml) 0.49"
- API returned: data.price = 1.99
- Replay: REPRODUCED
```

### 3. Business Truth Contracts
**Location:** `rehearsal-a5/truth-catalog.json`, `truth-wallet.json`

**Catalog contract** (2 checks):
- `apple-juice-price-shown-is-stored`: price extraction + `equalsClaim` validation
- `apple-pomace-price-shown-is-stored`: control check (passed consistently)

**Wallet contract** (1 check):
- `wallet-balance-shown-is-stored`: authenticated balance read

**Declared reads** (6 endpoints):
- `GET /rest/products/search`
- `GET /api/Quantitys/`
- `GET /api/Products/{id}`
- `GET /assets/i18n/en.json`
- `GET /rest/wallet/balance` (requires `Authorization: Bearer` header)

### 4. CLI Commands & Workflows

**Successful patterns from rehearsal:**
```bash
# 1. Local authorization grant (8-hour validity)
witness target authorize-local \
  --url http://127.0.0.1:3100 \
  --repo /path/to/grant-repo \
  --ttl-hours 8 \
  --output grant.json

# 2. Interactive sign-in session capture
witness auth \
  --url http://127.0.0.1:3100/ \
  --persona customer \
  --grant grant.json \
  --output sessions/customer.json

# 3. Signed scan with business truth checks
WITNESS_UNLICENSED_DEV=1 \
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
  --repo /path/to/grant-repo \
  --repo-url https://github.com/example/juice-validation \
  --license license.json \
  --license-public-key license-public.pem \
  --evidence-signing-key operator-evidence.pem \
  --evidence-signing-key-id witness-operator-2026-10 \
  --output runs/catalog-scan

# 4. Contradiction replay
WITNESS_UNLICENSED_DEV=1 \
witness replay \
  --bundle runs/catalog-scan \
  --grant grant.json \
  --local \
  --check apple-juice-price-shown-is-stored \
  --persona customer \
  --profile sessions/customer.json \
  --repo /path/to/grant-repo \
  --repo-url https://github.com/example/juice-validation \
  --license license.json \
  --license-public-key license-public.pem \
  --evidence-public-key operator-evidence.pub.pem \
  --evidence-signing-key operator-evidence.pem \
  --evidence-signing-key-id witness-operator-2026-10 \
  --output runs/catalog-replay

# 5. Evidence verification
witness verify \
  --bundle runs/catalog-scan \
  --evidence-public-key operator-evidence.pub.pem \
  --require-evidence-signature

# 6. Claim report generation
witness claims report \
  --bundle runs/catalog-scan \
  --replay runs/catalog-replay \
  --evidence-public-key operator-evidence.pub.pem \
  --output report-catalog.md
```

### 5. Evidence Signing Infrastructure

**Key pair generation** (operator-controlled):
```bash
node -e "const c=require('crypto'),f=require('fs');\
const k=c.generateKeyPairSync('ed25519');\
f.writeFileSync('operator-evidence.pem',\
  k.privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});\
f.writeFileSync('operator-evidence.pub.pem',\
  k.publicKey.export({type:'spki',format:'pem'}))"
```

**Evidence chain structure:**
- Chained JSONL entries with sha256 head hash
- Publisher Ed25519 signature covering manifest
- Independent verification via `witness verify` command

---

## Architecture Evidence Collected

From rehearsal and October 2026 controlled corpus docs:

**OWASP Juice Shop v20.2.0 validated characteristics:**
- Angular frontend (`@angular/core`)
- Node.js / Express backend
- SQLite data layer (`sqlite3`)
- REST-like API style
- Multi-package repository shape (root + frontend manifests)
- Stateful application with local authorization

**WITNESS capabilities demonstrated:**
- Angular SPA deep scanning
- Authenticated API reads with JWT headers
- Business truth `equalsClaim` numeric validation
- Contradiction detection and independent reproduction
- Safe mode write guard (13 blocked undeclared reads)
- Evidence publisher signature and verification
- SARIF output generation

**What this does NOT prove** (per evidence documentation):
- Customer-confirmed outcome: NOT_PROVEN
- Customer ROI/economics: NOT_PROVEN
- Live-money provider transaction: NOT_PROVEN
- Current-main release certification: NOT_PROVEN (runs predate 2026-11 tip)

---

## Coverage Gaps & Next Scenarios

### Immediate Priorities

#### 1. **Current-Main Recertification** (REQUIRED before any public claim)
**Status:** Rehearsal-a5 ran against October code; main tip is November 7.
```
Action: Re-run catalog + wallet scans on current main
Expected: Same verdicts (CONTRADICTION on catalog, CONSISTENT on wallet)
Risk: Changed code could invalidate historical evidence
Timeline: 1 hour setup + 10 minutes execution
```

#### 2. **Exploration Mode Benchmark** (missing from rehearsal)
**Status:** Rehearsal used `--max-pages 1` with explicit URLs; exploration not validated.
```
Scenario: Full site crawl with persona-aware navigation
Command: --mode full --explore --personas auto
Expected: Multi-page coverage, route discovery, action inventory
Validation: Compare discovered routes vs Juice Shop's known attack surface
Value: Proves WITNESS can map unknown applications
```

#### 3. **XSS Detection Validation** (high-value claim)
**Status:** Website claims "XSS traps" detection; no Juice Shop XSS evidence exists.
```
Scenario: Scan pages with known reflected/stored XSS vulnerabilities
Target: Juice Shop's search bar (XSS injection vectors documented)
Expected: DOM-based or reflected XSS finding in SARIF output
Validation: Compare WITNESS findings vs OWASP's XSS challenge list
```

#### 4. **SQL Injection Detection** (architectural claim)
**Status:** No SQL-related findings in rehearsal evidence.
```
Scenario: Scan login page, search endpoints for SQLi patterns
Expected: Either findings OR documented "not covered by current rules"
Critical: Website implies SQL safety validation exists
```

#### 5. **Repeatability Boundary** (mentioned but not fully documented)
**Status:** Doc references `1c6b4817` → `b7b45f93` two-run proof sequence.
```
Action: Generate repeatability proof using proof repeatability command
Expected: REPEATABLE_WITH_BOUNDED_VARIANCE verdict
Evidence: witness-repeatability-proof.v1.json artifact
```

### Secondary Benchmarks

#### 6. **Multi-Persona Journey Validation**
- Guest → Customer → Admin role transitions
- Different findings per persona (authorization-dependent contradictions)

#### 7. **Contract Variance Tolerance**
- Test `equalsClaim` with floating-point tolerances
- Date/timestamp claim validation
- Array/object field extraction patterns

#### 8. **Safe Mode Edge Cases**
- WebSocket connection blocking (Juice Shop doesn't use WS, but validate rejection)
- Undeclared POST marked as read-style (customer wants dangerous write allowed)
- Replay with modified declared-reads.json (should fail signature)

---

## Recommended Next Action

### Option A: Quick Re-Validation (2 hours)
**Goal:** Certify current main against historical Juice Shop evidence.
```bash
1. Verify Docker setup still exists (D:\tmp\juice-validation-20261029\)
2. Regenerate 8-hour grant
3. Re-run catalog + wallet scans with current WITNESS main
4. Compare verdict stability
5. Update evidence provenance with current commit SHA
```

### Option B: Expanded Benchmark Suite (1 day)
**Goal:** Fill critical gaps for website claims validation.
```bash
1. Option A (re-validation)
2. XSS detection scenario (search bar + known XSS challenges)
3. Exploration mode coverage (--explore with auto personas)
4. Repeatability proof generation
5. Document findings vs website claim accuracy
```

### Option C: Controlled Public Corpus (1 week)
**Goal:** Production-ready validation environment for continuous testing.
```bash
1. GitHub Actions workflow for Juice Shop validation
2. Pinned Docker images + automated setup
3. Matrix of scan modes (full, focused, business-truth)
4. Automated report publishing to docs/evidence/
5. Monthly recertification schedule
```

---

## Tooling Status

### Available CLI Commands
✅ `witness target authorize-local` — local grant generation  
✅ `witness auth` — session capture with headed browser  
✅ `witness scan` — deep behavioral audit  
✅ `witness replay` — contradiction reproduction  
✅ `witness verify` — evidence chain validation  
✅ `witness claims report` — Markdown report generation  
✅ `witness capabilities` — preflight contract validation  
✅ `witness proof repeatability` — two-run comparison  
✅ `witness gate` — release gate decision logic  

### Missing Utilities (would be useful)
❌ `witness juice-shop setup` — one-command Juice Shop + grant provisioning  
❌ `witness benchmark run` — predefined scenario execution  
❌ `witness evidence diff` — compare two run bundles  
❌ `witness finding explain` — detailed finding interpretation  

---

## Security & Evidence Protocols

### Evidence Key Management (from RUNBOOK.md)
1. **Private key:** Keep outside all repositories (`D:/witness-keys/`)
2. **Public key distribution:** Customers receive via second channel
3. **Key ID format:** `witness-operator-YYYY-MM` convention
4. **Session cleanup:** Delete `sessions/` folder after engagement (done in rehearsal)

### Grant Expiry Handling
- 8-hour TTL for local grants (chosen in rehearsal)
- All runs must complete before expiry
- Regenerate for each new engagement
- Never extend expired grants (security boundary)

### Data Retention (per DATA-HANDLING.md, referenced in RUNBOOK)
- Evidence bundles: Permanent retention (published proof artifacts)
- Session files: Delete on engagement close
- Customer data: Deletion date noted in cover letter
- Test accounts: Customer revokes after delivery

---

## Validation vs Production Claims Matrix

| Website Claim | Juice Shop Evidence | Status |
|---|---|---|
| "Behavioral audit" | ✅ Catalog + wallet scans | PROVEN |
| "Journey exploration" | ⚠️ Max 1 page in rehearsal | PARTIALLY PROVEN |
| "Signed evidence" | ✅ Ed25519 publisher sig | PROVEN |
| "Contradiction detection" | ✅ Price mismatch found | PROVEN |
| "Replay capability" | ✅ Reproduced finding | PROVEN |
| "Safe mode write guard" | ✅ 13 undeclared reads blocked | PROVEN |
| "XSS detection" | ❌ No XSS in rehearsal | NOT VALIDATED |
| "SQL safety" | ❌ No SQLi checks documented | NOT VALIDATED |
| "Multi-persona" | ⚠️ Customer only in rehearsal | PARTIALLY PROVEN |
| "Release gate" | ⚠️ Gate command exists, not run | NOT VALIDATED |

---

## Files Referenced

**Rehearsal artifacts:**
- `D:\witness-workspace\pilot-launch-20261029\rehearsal-a5\REHEARSAL-A5.md`
- `D:\witness-workspace\pilot-launch-20261029\RUNBOOK.md`
- `D:\witness-workspace\pilot-launch-20261029\DECISION.md`

**Historical docs:**
- `D:\witness-workspace\phase-e-review-scratch\iso\docs\controlled-juice-shop-corpus.md`
- `D:\witness-workspace\phase-e-review-scratch\iso\docs\real-world-juice-shop-evidence.v1.md`

**SQLite state snapshots:**
- `D:\witness-workspace\pilot-launch-20261029\rehearsal-a5\state\presignin-juiceshop.sqlite`
- `D:\witness-workspace\pilot-launch-20261029\rehearsal-a5\state\after-juiceshop.sqlite`
- `D:\witness-workspace\pilot-launch-20261029\rehearsal-a5\state\fault-juiceshop.sqlite`

---

## Conclusion

**WITNESS has working, validated Juice Shop benchmark infrastructure.** The October 30 rehearsal demonstrated core capabilities with signed evidence. The next step is **current-main recertification** to update provenance, followed by **exploration mode and XSS detection** scenarios to close validation gaps before public launch claims.

**Recommendation:** Run Option B (expanded benchmark suite) within 48 hours to certify website claims against real evidence before any pricing page goes live.
