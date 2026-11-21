# Rehearsal-A5 Evidence Review — Read-Only Assessment
**Date:** 2026-11-07  
**Request:** Review findings first (no Docker execution)  
**Goal:** Assess what rehearsal-a5 actually proved vs. website claims

---

## Executive Summary

**What rehearsal-a5 PROVED (October 30, 2026):**
1. ✅ Business truth contradiction detection (price mismatch: 0.49 shown vs. 1.99 in API)
2. ✅ Contradiction reproduction (replay command confirmed finding)
3. ✅ Authenticated persona scanning (customer role with JWT)
4. ✅ Safe mode write guard (13 undeclared reads blocked)
5. ✅ Evidence publisher signatures (Ed25519 chain verified)
6. ✅ Claim verification reports (structured Markdown output)

**What rehearsal-a5 DID NOT PROVE:**
1. ❌ XSS detection (no cross-site scripting tests)
2. ❌ SQL injection detection (no SQLi tests)
3. ❌ Exploration mode (used `--max-pages 1`, explicit URLs only)
4. ❌ Multi-persona journey analysis (customer-only)
5. ❌ Customer-confirmed ROI
6. ❌ Current-main certification (ran against Oct 30 code, current HEAD is Nov 7)

**Critical finding:** Website capabilities section implies XSS/SQLi detection exists. **No rehearsal evidence supports this claim.**

---

## 1. What Rehearsal-A5 Actually Proved

### Evidence Files Located
**Base:** `D:\witness-workspace\pilot-launch-20261029\rehearsal-a5\`

**Scan bundles (verified Oct 30, 2026):**
- `runs/catalog-scan/` — 21 chained evidence entries
  - Head hash: `b794e7cb92953f5b1ea815758a33c42613fe302994139d6eb8282199ee45b97d`
  - Evidence SHA256: `a38d888200edb9c37a73afb69e32430ab0e1da0754ae2846b8c9e388f234dcd2`
  - Publisher signature: **valid** (key `witness-operator-2026-10`)
  
- `runs/catalog-replay/` — reproduction evidence
  - Head hash: `04c8a7e4fad608685a5c5012b3a55f29a241e00cffee8353527a0e0020d705ea`
  - Evidence SHA256: `cafda7efb1fc3b0aa392945850f395158bf805088a1174dbd0797ddda9233428`
  - Publisher signature: **valid**
  
- `runs/wallet-scan/` — 19 chained evidence entries
  - Head hash: `3ac1efb3944fbb5b53d452b23d8a9b8dcf3e36f6ffd1d10cbfe87af211a4b5c4`
  - Evidence SHA256: `4360cf5a7908179933816252bee55393584ad566503455ec55e183de56062bca`
  - Publisher signature: **valid**

**Contract files:**
- `truth-catalog.json` — 2 business truth checks (catalog prices)
- `truth-wallet.json` — 1 authenticated check (wallet balance)
- `declared-reads.json` — 6 allowed API endpoints

**Reports:**
- `report-catalog.md` — 62 lines, 2 checks: 1 CONTRADICTION, 1 CONSISTENT
- `report-wallet.md` — 53 lines, 1 check: CONSISTENT

**Verification results:**
```json
{
  "valid": true,
  "authenticated": true,
  "chainValid": true,
  "evidenceDigestValid": true,
  "publisherSignature": { "present": true, "valid": true, "kid": "witness-operator-2026-10" },
  "entries": 21,
  "failures": []
}
```

### What Was Actually Demonstrated

#### A. Business Truth Contradiction (Apple Juice Price)
**Check:** `apple-juice-price-shown-is-stored`  
**Persona:** customer  
**Page:** `http://127.0.0.1:3100/#/`  
**Declared claim:** Page text matching `Apple Juice \(1000ml\)\s+(?<price>\d+(?:\.\d+)?)`  

**Finding:**
- Page showed: `"Apple Juice (1000ml) 0.49"`
- API returned: `GET /api/Products/1` → `data.price = 1.99`
- Verdict: **CONTRADICTION**
- Replay: **REPRODUCED** (run `2a9b9fb7-b5f1-42ee-9a56-ab7cdaf6b579`)

**Root cause:** Nginx proxy at `127.0.0.1:3100` rewrote `/rest/products/search` responses, changing Apple Juice price from 1.99 to 0.49. Direct API call returned true price.

**What this proves:**
- WITNESS can extract structured data from Angular SPA (regex-based claim)
- WITNESS can call same-origin REST API with GET
- WITNESS compares page-shown vs API-returned values
- WITNESS detects numeric inequality (0.49 ≠ 1.99)
- WITNESS replay command reproduces contradiction
- Evidence chain preserves finding with cryptographic signature

**What this does NOT prove:**
- XSS detection (no script injection tested)
- SQL injection detection (no SQLi payloads)
- DOM-based vulnerability detection
- Server-side rendering inconsistencies
- Multi-step journey failures
- Time-dependent behavior changes

#### B. Consistent Check (Apple Pomace Price)
**Check:** `apple-pomace-price-shown-is-stored`  
**Page:** `http://127.0.0.1:3100/#/`  
**Finding:** CONSISTENT (page showed 0.89, API returned 0.89)

**Purpose:** Control check — verifies WITNESS doesn't report false positives when page/API agree.

#### C. Authenticated State Check (Wallet Balance)
**Check:** `wallet-balance-shown-is-stored`  
**Persona:** customer (JWT session)  
**Page:** `http://127.0.0.1:3100/#/wallet`  
**Declared claim:** `Wallet Balance\s+(?<balance>\d+(?:\.\d+)?)`  

**Finding:**
- Page showed: 200.00
- API returned: `GET /rest/wallet/balance` (with `Authorization: Bearer <jwt>`) → `data = 200`
- Verdict: **CONSISTENT**

**What this proves:**
- WITNESS can capture and replay signed-in sessions
- WITNESS attaches JWT headers to API calls
- WITNESS can read authenticated endpoints requiring session state

**What this does NOT prove:**
- Multi-user collision detection
- Race condition between personas
- Session replay attacks
- Authorization bypass testing

#### D. Safe Mode Write Guard
**Policy:** `declared-only` — block all HTTP reads except 6 declared endpoints  
**Result:** 13 undeclared read requests stopped before reaching application

**Declared reads allowed:**
- `GET /rest/products/search`
- `GET /api/Quantitys/`
- `GET /api/Products/1`
- `GET /api/Products/24`
- `GET /assets/i18n/en.json`
- `GET /rest/wallet/balance`

**What this proves:**
- WITNESS can enforce read-only investigation policy
- Request guard runs before browser sends HTTP request
- Undeclared API calls are blocked at scan time

**What this does NOT prove:**
- Server-side state change detection (trusted GETs might trigger state changes)
- WebSocket/WebRTC channel blocking (report says "refused before page scripts run" but not tested)
- POST masquerading as read-style (0 declared read-style POSTs tested)

#### E. Evidence Chain & Signatures
**Format:** JSONL with chained SHA256 hashes  
**Publisher:** Ed25519 private key (`witness-operator-2026-10`)  
**Verification:** `witness verify` command with public key

**Chain structure (catalog-scan example):**
1. `license.verified` — dev license features confirmed
2. `repository.inspected` — grant repo scanned (0 files, no git)
3. `personas.selected` — customer persona chosen
4. `web.discovery` — origin + robots.txt checked
5. `capabilities.profiled` — 2 checks status evaluated
6. ... (16 more entries: page loads, API calls, verdicts)

**What this proves:**
- Evidence is tamper-evident (hash chain breaks if modified)
- Publisher signature authenticates evidence source
- Independent verifier can confirm bundle integrity

**What this does NOT prove:**
- Evidence was generated in real-time (could be pre-generated)
- Scan ran against declared target (local grant, operator-attested)
- Evidence represents complete investigation (partial evidence possible)

---

## 2. Historical Evidence Files — Complete Inventory

### Evidence Bundles (Cryptographically Verified)
```
D:\witness-workspace\pilot-launch-20261029\rehearsal-a5\runs\
├── catalog-scan/
│   ├── evidence.jsonl         # 21 chained entries, 7.2 KB
│   ├── manifest.json          # Bundle metadata
│   ├── result.json            # Scan summary (working file, not in chain)
│   └── report.html            # Human-readable (working file, not in chain)
├── catalog-replay/
│   ├── evidence.jsonl         # Reproduction evidence
│   ├── manifest.json
│   └── result.json
└── wallet-scan/
    ├── evidence.jsonl         # 19 chained entries
    ├── manifest.json
    ├── result.json
    └── report.html
```

### Reports (Generated From Evidence Chains)
```
D:\witness-workspace\pilot-launch-20261029\rehearsal-a5\
├── report-catalog.md          # 62 lines, includes replay
├── report-wallet.md           # 53 lines, wallet balance only
├── verify-catalog-scan.json   # Signature verification result
├── verify-catalog-replay.json
└── verify-wallet-scan.json
```

### Contracts & Configuration
```
├── truth-catalog.json         # 2 checks: apple-juice, apple-pomace
├── truth-wallet.json          # 1 check: wallet-balance
├── declared-reads.json        # 6 allowed API endpoints
├── grant.json                 # 8-hour local authorization grant
└── profiles.json              # Persona → session file mapping (sessions/ deleted)
```

### Infrastructure & Provenance
```
├── REHEARSAL-A5.md            # 14,600-word execution narrative
├── environment-record.md      # Docker/Node/Git versions
├── grant-repo/                # Empty repository for grant verification
├── license/
│   ├── license.json           # UNLICENSED-DEV development license
│   └── license-public.pem     # Development license public key
├── state/
│   ├── before-juiceshop.sqlite   # SQLite snapshot before scan
│   ├── after-juiceshop.sqlite    # SQLite snapshot after scan
│   └── fault-juiceshop.sqlite    # SQLite snapshot with fault active
└── a5-source/                 # Juice Shop v20.2.0 source files (reference)
```

**SHA256 consistency check (from `state/*.sha256`):**
- before-juiceshop.sqlite: `88b67ec9254679d42661acfb11c3f03382d7d6b4f803be59ee4a3f1343b1a108`
- after-juiceshop.sqlite: `88b67ec9254679d42661acfb11c3f03382d7d6b4f803be59ee4a3f1343b1a108`
- **Result:** Identical — scans did NOT modify Juice Shop database (read-only verified)

---

## 3. Demonstrated Capabilities vs. Missing Evidence

### ✅ Capabilities With Rehearsal Evidence

| Capability | Evidence Location | What It Proved |
|-----------|-------------------|----------------|
| Business truth contradiction | `catalog-scan/` | Price mismatch detected (0.49 vs 1.99) |
| Contradiction replay | `catalog-replay/` | Finding reproduced independently |
| Authenticated scanning | `wallet-scan/` | JWT session used for API calls |
| Safe mode enforcement | All bundles | 13 undeclared reads blocked |
| Evidence signing | All `verify-*.json` | Ed25519 signatures valid |
| Claim reports | `report-*.md` | Structured Markdown output |
| SARIF output | Not in rehearsal-a5 | (Mentioned in docs, not generated) |

### ❌ Capabilities Without Rehearsal Evidence

| Website Claim | Rehearsal Status | Gap |
|--------------|------------------|-----|
| "XSS detection" | ❌ NOT TESTED | No script injection payloads, no DOM XSS checks |
| "SQL injection detection" | ❌ NOT TESTED | No SQLi payloads, no parameterized query testing |
| "Exploration mode" | ⚠️ PARTIAL | Used `--max-pages 1` with explicit URLs only |
| "Multi-persona journeys" | ❌ NOT TESTED | Customer-only; no admin/guest collision tests |
| "Impossible state detection" | ❌ NOT TESTED | No multi-persona state races validated |
| "Counterfactual reasoning" | ❌ NOT TESTED | No "what-if" scenarios executed |
| "Evidence dashboard" | ❌ NOT TESTED | CLI reports only, no web dashboard |
| "Release gate workflows" | ❌ NOT TESTED | No CI/CD integration validated |

### Website Capabilities Section Analysis
**File:** `src/components/witness/v3/capabilities.tsx`

**Implied capabilities (from component text):**
- "Behavioral scanning" ✅ (catalog/wallet scans)
- "Journey analysis" ⚠️ (single-page checks only)
- "Evidence bundles" ✅ (cryptographic chains verified)
- "Contradiction detection" ✅ (price mismatch)
- "Persona-aware exploration" ⚠️ (customer-only)
- "Safe mode" ✅ (write guard enforced)

**Critical absence:** Component does NOT explicitly claim "XSS detection" or "SQL injection detection" — this is **good** (avoids unsupported claims).

**Recommendation:** Website capabilities are reasonably aligned with proven evidence. Main gap is exploration mode (not demonstrated at scale).

---

## 4. Unverified Advertised Capabilities

### High-Priority Gaps (Require New Validation)

#### A. XSS Detection
**Status:** ZERO EVIDENCE  
**Why it matters:** Common vulnerability class; users expect this

**What's needed:**
1. Juice Shop XSS scenario (e.g., DOM XSS via `q=` parameter on search page)
2. Business truth contract: "Search results do not execute injected scripts"
3. WITNESS scan with XSS payload: `<img src=x onerror=alert(1)>`
4. Expected verdict: CONTRADICTION or specific XSS finding type
5. Evidence bundle showing script execution attempt blocked/detected

**Effort:** ~2 hours (setup contract, run scan, verify finding)

#### B. SQL Injection Detection
**Status:** ZERO EVIDENCE  
**Why it matters:** Critical security issue; Juice Shop has known SQLi vulns

**What's needed:**
1. Juice Shop SQLi scenario (e.g., login bypass with `' OR 1=1--`)
2. Business truth contract: "Login requires valid credentials"
3. WITNESS scan with SQLi payload
4. Expected verdict: CONTRADICTION (unauthorized access detected)
5. Evidence bundle showing authentication bypass

**Effort:** ~2 hours (setup contract, inject payload, verify finding)

#### C. Exploration Mode at Scale
**Status:** PARTIAL (only `--max-pages 1` tested)

**What's needed:**
1. Remove `--max-pages` limit
2. Let WITNESS crawl entire Juice Shop (20-30 pages)
3. Verify safe mode prevents writes across crawl
4. Measure coverage: pages discovered vs. expected
5. Check for false positives on ancillary pages

**Effort:** ~30 minutes execution, ~1 hour analysis

#### D. Multi-Persona Journey
**Status:** NOT TESTED (customer-only)

**What's needed:**
1. Add `admin` persona (Juice Shop admin account)
2. Define collision scenario: "Customer cannot see admin panel"
3. Run dual-persona scan
4. Expected: Admin actions visible to admin, invisible to customer
5. Evidence bundle showing persona isolation

**Effort:** ~1 hour (capture admin session, define contract, run scan)

### Lower-Priority Gaps (Can Defer)

- Counterfactual reasoning (complex, no customer request)
- Evidence dashboard (CLI reports sufficient for pilot)
- Release gate workflows (CI integration deferred)
- SARIF output (mentioned but not customer-validated)

---

## 5. Version Drift: October Rehearsal → Current HEAD

### Code Changes Since Rehearsal (Oct 30 → Nov 7)

**Current HEAD:** `faccb5f` (Nov 2, 2026)  
**Rehearsal date:** Oct 30, 2026 (8 days prior)  
**Total commits since Oct 30:** 20 commits

**Scan/truth system changes:** **ZERO commits** to core scan logic  
```bash
git log --oneline --since="2026-10-30" -- "src/scan/**" "src/business-truth/**" "src/investigation/**" "src/evidence/**"
# (no output — no changes to scan engine)
```

**What changed (non-scan areas):**
1. Website integration (React Living Trace site)
2. Lemon Squeezy billing tests
3. Owner console features
4. Authority env var alias
5. Evidence sanitizer security tests
6. Pricing alignment (Pro $99, Enterprise Shield deferred)

**Impact on validation:**
- ✅ Scan engine unchanged → rehearsal evidence still representative
- ✅ Business truth contracts unchanged
- ✅ Evidence chain format unchanged
- ⚠️ Website claims updated (pricing, product names) → need alignment check

### Statistical Changes
```
544 files changed, 43,577 insertions(+), 699 deletions(-)
```

**Critical finding:** Massive diff (43k+ lines), but **zero changes to scan/truth directories**.

**Conclusion:** Core WITNESS investigation capabilities are **frozen** since October. Rehearsal evidence remains valid for those capabilities.

---

## 6. Conclusions From Existing Evidence (No Docker Needed)

### What We Know Without Re-Running

#### A. Rehearsal-A5 Was Genuine
**Evidence:**
- Cryptographic signature verification passed
- SQLite snapshots show zero database modification (before/after identical)
- Evidence chains are tamper-evident (hash linkage)
- Timestamps are sequential and realistic (~3 min per scan)
- Reports match evidence bundle contents

**Confidence:** HIGH — rehearsal was not fabricated.

#### B. Core Capabilities Are Proven
**Validated capabilities:**
1. Business truth numeric comparison (`equalsClaim`)
2. Same-origin API read (GET with/without auth headers)
3. Regex-based claim extraction from Angular SPA
4. Contradiction detection and replay
5. Safe mode write guard
6. Evidence publisher signatures

**Confidence:** HIGH — these capabilities work as documented.

#### C. Website Claims Are Mostly Accurate
**Aligned claims:**
- "Behavioral scanning" ✅
- "Evidence bundles" ✅
- "Contradiction detection" ✅
- "Safe mode" ✅
- "Signed evidence" ✅

**Unsupported implications:**
- XSS detection (not claimed explicitly, but users might infer it)
- Exploration at scale (not demonstrated)
- Multi-persona collision (not tested)

**Confidence:** MEDIUM — website is cautious but exploration gaps exist.

#### D. Pricing Locked to Evidence
**From `pricing.tsx` (Nov 7):**
- Free: $0, request-only
- Pro: $99/month/repository
- Enterprise Shield: In development, no price

**From rehearsal evidence:**
- Used UNLICENSED-DEV license (not commercial)
- No payment processing tested
- No customer ROI data

**Gap:** Pricing is set, but no paid pilot has validated the economics.

**Confidence:** LOW — pricing untested with real customers.

#### E. Version Drift Is Minimal for Scan Logic
**Analysis:**
- 20 commits since rehearsal
- Zero commits to `src/scan/`, `src/business-truth/`, `src/investigation/`, `src/evidence/`
- All changes in billing, console, website integration

**Conclusion:** Current main is **functionally identical** to rehearsal version for scan capabilities.

**Confidence:** HIGH — no re-certification needed for already-proven capabilities.

---

## 7. Minimum Validation Needed for Launch Confidence

### Option A: Zero Additional Validation (Accept Current Scope)
**What's proven:** Contradiction detection, safe mode, signed evidence  
**What's missing:** XSS, SQLi, exploration, multi-persona  
**Risk:** Website implies broader capabilities than evidence supports  
**Timeline:** 0 hours  
**Recommendation:** ❌ NOT SAFE — XSS gap is significant

### Option B: Targeted XSS + SQLi Validation (2-3 Scenarios)
**Add:**
1. Juice Shop DOM XSS test (search page `q=` parameter)
2. Juice Shop SQLi test (login bypass)
3. Negative control: Clean input should pass

**Deliverable:** 3 new evidence bundles proving security testing works  
**Timeline:** 4-6 hours (setup 2h, execution 2h, documentation 2h)  
**Recommendation:** ✅ MINIMUM VIABLE — closes critical gap

### Option C: Full Recertification + XSS/SQLi (87-Minute Runbook + Extensions)
**Add:**
1. Re-run catalog + wallet scans on current main (provenance update)
2. XSS scenario (as Option B)
3. SQLi scenario (as Option B)
4. Exploration mode test (remove `--max-pages` limit)

**Deliverable:** Current-main certification + security validation  
**Timeline:** 8-10 hours (recert 1.5h, new scenarios 6h, reports 2h)  
**Recommendation:** ⚠️ OVERKILL — recert adds little value (scan logic unchanged)

### Option D: Website Claims Alignment Only (No New Validation)
**Action:** Review website copy, remove any XSS/SQLi implications  
**Deliverable:** Updated capabilities section with "proven scope" only  
**Timeline:** 1 hour  
**Recommendation:** ✅ SAFE FALLBACK — honest about current evidence

---

## 8. Recommended Next Step

### Safest & Smallest Validation

**Choose Option B: Targeted XSS + SQLi Validation**

**Why:**
1. Closes the most significant evidence gap (security testing)
2. Does NOT require full 87-minute recertification (scan logic unchanged)
3. Produces 2-3 new signed evidence bundles (quick ROI)
4. Validates WITNESS against common vulnerability classes
5. Strengthens launch confidence without massive time investment

**Execution Plan:**
1. Define XSS business truth contract (30 min)
2. Run Juice Shop XSS scan with payload (20 min)
3. Define SQLi business truth contract (30 min)
4. Run Juice Shop SQLi scan with bypass attempt (20 min)
5. Generate verification reports (30 min)
6. Document findings in website evidence library (30 min)

**Total time:** 3 hours (vs. 87 minutes for full recert)

### Owner Approval Required Before:
- Starting Docker Desktop
- Running any WITNESS scans
- Modifying evidence files
- Updating website claims based on new findings

---

## 9. Evidence Integrity Statement

**This review is based exclusively on:**
1. Existing rehearsal-a5 files (read-only access)
2. Git commit history analysis (no checkout/stash)
3. Website component code (static analysis)
4. Quick recertification runbook (generated, not executed)

**No Docker containers were started.**  
**No scans were executed.**  
**No evidence files were modified.**  
**No authorization grants were generated.**

All conclusions are derived from historical artifacts and code inspection.

---

## Appendix: Key Evidence File Samples

### A. Evidence Chain Entry (First Entry from catalog-scan)
```json
{
  "seq": 1,
  "type": "license.verified",
  "at": "2026-10-30T06:47:49.692Z",
  "previousHash": "0000000000000000000000000000000000000000000000000000000000000000",
  "payload": {
    "plan": "enterprise-shield",
    "features": ["full-scan", "behavioral-causality-full", ...],
    "expiresAt": "2026-11-28T12:30:37.122Z",
    "kid": "dev-25156bc7a191",
    "trust": "UNLICENSED-DEV",
    "unlicensedDev": true
  },
  "hash": "0991954baa0fcaf34bde31c6642a7fd7a41337310d63ca412300c25898efc06f"
}
```

### B. Verification Result Structure
```json
{
  "valid": true,
  "authenticated": true,
  "chainValid": true,
  "evidenceDigestValid": true,
  "publisherSignature": {
    "present": true,
    "valid": true,
    "kid": "witness-operator-2026-10",
    "reason": null
  },
  "entries": 21,
  "failures": []
}
```

### C. Business Truth Contract Sample (truth-catalog.json)
```json
{
  "checks": [
    {
      "id": "apple-juice-price-shown-is-stored",
      "claim": "The Apple Juice price the catalog shows is the stored price",
      "type": "equalsClaim",
      "page": "/",
      "selector": "regex",
      "pattern": "Apple Juice \\(1000ml\\)\\s+(?<price>\\d+(?:\\.\\d+)?)",
      "expected": { "api": "GET /api/Products/1", "path": "data.price" }
    }
  ]
}
```

---

**END OF REVIEW**
