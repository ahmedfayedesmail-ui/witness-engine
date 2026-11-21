# Quick Re-Validation Runbook — Current Main Certification
**Target:** OWASP Juice Shop v20.2.0  
**Goal:** Certify current WITNESS main (Nov 2026) reproduces October rehearsal results  
**Duration:** ~2 hours (setup 1.5h, execution 30m)

---

## Prerequisites Checklist

- [ ] Docker Desktop running (engine 29.9.2 or newer)
- [ ] Juice Shop environment exists at `D:\tmp\juice-validation-20261029\`
- [ ] WITNESS main at `D:\witness-workspace\phase-e-integration-review-20261023\`
- [ ] Operator evidence keys accessible (or generate new pair)
- [ ] Git Bash terminal with `MSYS_NO_PATHCONV=1` set

---

## Step 0: Environment Verification (10 min)

### Check Docker Status
```bash
docker version
docker ps -a | grep juice
```
**Expected:** Docker client/server both running, no errors.

### Check Juice Shop Containers
```bash
cd D:/tmp/juice-validation-20261029
cat isolation.txt
```
**Expected:** Two containers listed:
- `witness-juice-app-20261029` (no published ports)
- `witness-juice-proxy-20261029` (127.0.0.1:3100)

### Restore Lab (if containers missing)
```bash
cd D:/tmp/juice-validation-20261029/fault2
bash setup.sh
```
**Expected:** Exit 0, both containers running within 30 seconds.

### Verify Isolation
```bash
docker logs witness-juice-proxy-20261029 2>&1 | tail -5
curl -I http://127.0.0.1:3100/ 2>&1 | head -5
```
**Expected:** Nginx access log empty, curl returns 200 OK with Juice Shop headers.

---

## Step 1: Generate Fresh Authorization (5 min)

### Set Environment
```bash
export MSYS_NO_PATHCONV=1
W=D:/witness-workspace/phase-e-integration-review-20261023
E=D:/witness-workspace/witness-website-redesign/docs/validation/runs/2026-11-07-recert
T=D:/tmp/juice-validation-20261029
```

### Create Output Directory
```bash
mkdir -p "$E/sessions"
```

### Generate 8-Hour Grant
```bash
node "$W/bin/witness.js" target authorize-local \
  --url http://127.0.0.1:3100 \
  --repo "$T/grant-repo" \
  --ttl-hours 8 \
  --output "$E/grant.json"
```

**Expected output:**
```json
{
  "schema": "witness-authorization-grant.v2",
  "grantId": "<uuid>",
  "url": "http://127.0.0.1:3100",
  "scopes": ["read", "safe-exploration", "reproduction"],
  "validUntil": "2026-11-07T...",
  "verificationType": "local-repository"
}
```

**Stop if:** Grant is refused or `validUntil` is not ~8 hours from now.

---

## Step 2: Capture Signed-In Session (15 min, headed browser)

### Retrieve Demo Password
```bash
grep -A 2 "email: demo" "$T/a5-source/data_static_users.yml"
```
**Expected:** Shows demo user's password (plaintext in seed file).

### Launch Interactive Sign-In
```bash
node "$W/bin/witness.js" auth \
  --url http://127.0.0.1:3100/ \
  --persona customer \
  --grant "$E/grant.json" \
  --output "$E/sessions/customer.json"
```

**Manual steps in opened Chromium window:**
1. Click "Account" → "Login"
2. Email: `demo` (no domain, Juice Shop seed quirk)
3. Password: (from grep above)
4. Click "Log in"
5. Dismiss welcome banner and cookie notice
6. Type `http://127.0.0.1:3100/#/wallet` in address bar (DO NOT press Enter)
7. Verify "Wallet Balance 200.00" is visible
8. Return to terminal, press Enter

**Expected:** Session file written, contains `cookies` and `origins` arrays.

**Stop if:** Login fails, wallet doesn't show 200.00, or session file is empty.

### Create Profiles Mapping
```bash
cat > "$E/profiles.json" << 'EOF'
{"customer": "D:/witness-workspace/witness-website-redesign/docs/validation/runs/2026-11-07-recert/sessions/customer.json"}
EOF
```

---

## Step 3: Evidence Key Pair (5 min, one-time)

### Check Existing Keys
```bash
ls -lh D:/witness-keys/operator-evidence*.pem 2>/dev/null
```

### Generate New Pair (if missing)
```bash
mkdir -p D:/witness-keys
cd D:/witness-keys
node -e "const c=require('crypto'),f=require('fs');\
const k=c.generateKeyPairSync('ed25519');\
f.writeFileSync('operator-evidence-2026-11.pem',\
  k.privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});\
f.writeFileSync('operator-evidence-2026-11.pub.pem',\
  k.publicKey.export({type:'spki',format:'pem'}))"
sha256sum operator-evidence-2026-11.pub.pem
```

**Expected:** Two PEM files, private key mode 0600, public key SHA256 printed.

**Store:**
- Private key: `D:/witness-keys/operator-evidence-2026-11.pem`
- Public key: `D:/witness-keys/operator-evidence-2026-11.pub.pem`
- Key ID: `witness-operator-2026-11`

---

## Step 4: Copy Business Truth Contracts (2 min)

```bash
cp D:/witness-workspace/pilot-launch-20261029/rehearsal-a5/truth-catalog.json "$E/"
cp D:/witness-workspace/pilot-launch-20261029/rehearsal-a5/truth-wallet.json "$E/"
cp D:/witness-workspace/pilot-launch-20261029/rehearsal-a5/declared-reads.json "$E/"
```

### Verify Contract Structure
```bash
jq '.checks | length' "$E/truth-catalog.json"
jq '.checks | length' "$E/truth-wallet.json"
jq '.declaredReads | length' "$E/declared-reads.json"
```
**Expected:** 2, 1, 6 (catalog checks, wallet checks, declared reads).

---

## Step 5: Preflight Validation (3 min)

### Check Catalog Contract
```bash
WITNESS_UNLICENSED_DEV=1 \
node "$W/bin/witness.js" capabilities \
  --truth "$E/truth-catalog.json" \
  --write-allowlist "$E/declared-reads.json" \
  --get-policy declared-only
```
**Expected:** Both checks show `canConfirm: true`.

### Check Wallet Contract (requires auth header)
```bash
WITNESS_UNLICENSED_DEV=1 \
WITNESS_A5_AUTH="$(node D:/witness-workspace/pilot-launch-20261029/rehearsal-a5/a5-token.mjs header)" \
node "$W/bin/witness.js" capabilities \
  --truth "$E/truth-wallet.json" \
  --write-allowlist "$E/declared-reads.json" \
  --get-policy declared-only
```
**Expected:** Check shows `canConfirm: true` (not `observer_precondition_failed`).

**Stop if:** Any check shows `canConfirm: false` without explanation.

---

## Step 6: Apply Fault (Catalog Scenario Only) (2 min)

### Backup Original Config
```bash
cp "$T/proxy/default.conf" "$T/proxy/default.conf.backup-$(date +%s)"
```

### Inject Price Fault
```bash
cp "$T/fault/default.conf.fault" "$T/proxy/default.conf"
docker kill -s HUP witness-juice-proxy-20261029
sleep 2
```

### Verify Fault Active
```bash
curl -s 'http://127.0.0.1:3100/api/Products/1' | jq '.data.price'
# Real API: 1.99
curl -s 'http://127.0.0.1:3100/rest/products/search?q=' | jq '.data[0].price'
# Proxied search response: 0.49
```
**Expected:** API returns 1.99, search returns 0.49 (proxy rewrite active).

---

## Step 7: Execute Signed Scans (20 min)

### Environment Variables
```bash
LIC="--repo $T/grant-repo --repo-url https://github.com/example/juice-validation-20261029 \
     --license $T/license/license.json --license-public-key $T/license/license-public.pem"
SIGN="--evidence-signing-key D:/witness-keys/operator-evidence-2026-11.pem \
      --evidence-signing-key-id witness-operator-2026-11"
SCAN="scan --grant $E/grant.json --local --max-pages 1 \
      --write-allowlist $E/declared-reads.json --get-policy declared-only"
```

### A. Wallet Scan (expects CONSISTENT)
```bash
WITNESS_UNLICENSED_DEV=1 \
WITNESS_A5_AUTH="$(node D:/witness-workspace/pilot-launch-20261029/rehearsal-a5/a5-token.mjs header)" \
node "$W/bin/witness.js" $SCAN \
  --url http://127.0.0.1:3100/#/wallet \
  --personas customer \
  --profiles "$E/profiles.json" \
  --truth "$E/truth-wallet.json" \
  $LIC $SIGN \
  --output "$E/runs/wallet-scan" \
  2>&1 | tee "$E/runs/wallet-scan.log"
```
**Expected:** Exit 0, `businessTruthContradictions: 0`.

### B. Catalog Scan (expects CONTRADICTION)
```bash
WITNESS_UNLICENSED_DEV=1 \
node "$W/bin/witness.js" $SCAN \
  --url http://127.0.0.1:3100/#/ \
  --personas customer \
  --profiles "$E/profiles.json" \
  --truth "$E/truth-catalog.json" \
  $LIC $SIGN \
  --output "$E/runs/catalog-scan" \
  2>&1 | tee "$E/runs/catalog-scan.log"
```
**Expected:** Exit 10 (findings recorded), `businessTruthContradictions: 1`.

**Stop if:** Exit codes differ, or verdicts don't match rehearsal (wallet CONSISTENT, catalog CONTRADICTION).

---

## Step 8: Replay Contradiction (10 min)

```bash
WITNESS_UNLICENSED_DEV=1 \
node "$W/bin/witness.js" replay \
  --bundle "$E/runs/catalog-scan" \
  --grant "$E/grant.json" \
  --local \
  --check apple-juice-price-shown-is-stored \
  --persona customer \
  --profile "$E/sessions/customer.json" \
  $LIC \
  --evidence-public-key D:/witness-keys/operator-evidence-2026-11.pub.pem \
  $SIGN \
  --output "$E/runs/catalog-replay" \
  2>&1 | tee "$E/runs/catalog-replay.log"
```

**Expected:** Exit 0, output contains `"outcome": "reproduced"`.

**Stop if:** Exit 20 (not reproduced) or 21 (undecided) — fault may not be active.

---

## Step 9: Verify Evidence Chains (5 min)

### Wallet Bundle
```bash
node "$W/bin/witness.js" verify \
  --bundle "$E/runs/wallet-scan" \
  --evidence-public-key D:/witness-keys/operator-evidence-2026-11.pub.pem \
  --require-evidence-signature \
  | tee "$E/runs/verify-wallet.json"
```
**Expected:** `"valid": true, "authenticated": true`.

### Catalog Scan Bundle
```bash
node "$W/bin/witness.js" verify \
  --bundle "$E/runs/catalog-scan" \
  --evidence-public-key D:/witness-keys/operator-evidence-2026-11.pub.pem \
  --require-evidence-signature \
  | tee "$E/runs/verify-catalog-scan.json"
```
**Expected:** `"valid": true, "authenticated": true`.

### Catalog Replay Bundle
```bash
node "$W/bin/witness.js" verify \
  --bundle "$E/runs/catalog-replay" \
  --evidence-public-key D:/witness-keys/operator-evidence-2026-11.pub.pem \
  --require-evidence-signature \
  | tee "$E/runs/verify-catalog-replay.json"
```
**Expected:** `"valid": true, "authenticated": true`.

**Stop if:** Any bundle shows `valid: false` or `authenticated: false`.

---

## Step 10: Generate Reports (3 min)

### Wallet Report
```bash
node "$W/bin/witness.js" claims report \
  --bundle "$E/runs/wallet-scan" \
  --evidence-public-key D:/witness-keys/operator-evidence-2026-11.pub.pem \
  --output "$E/report-wallet.md"
```

### Catalog Report (with replay)
```bash
node "$W/bin/witness.js" claims report \
  --bundle "$E/runs/catalog-scan" \
  --replay "$E/runs/catalog-replay" \
  --evidence-public-key D:/witness-keys/operator-evidence-2026-11.pub.pem \
  --output "$E/report-catalog.md"
```

**Expected:** Two Markdown files, wallet ~50 lines, catalog ~62 lines.

### Quick Verification
```bash
grep "CONTRADICTION\|CONSISTENT\|REPRODUCED" "$E/report-catalog.md"
grep "CONTRADICTION\|CONSISTENT" "$E/report-wallet.md"
```
**Expected:**
- Catalog: "CONTRADICTION", "REPRODUCED"
- Wallet: "CONSISTENT"

---

## Step 11: Restore Environment (2 min)

### Remove Fault
```bash
cp "$T/fault/default.conf.original" "$T/proxy/default.conf"
docker kill -s HUP witness-juice-proxy-20261029
sleep 2
```

### Verify Restoration
```bash
curl -s 'http://127.0.0.1:3100/rest/products/search?q=' | jq '.data[0].price'
# Should now return 1.99 (no proxy manipulation)
cmp "$T/proxy/default.conf" "$T/fault/default.conf.original" && echo "CONFIG RESTORED"
```

### Cleanup Sensitive Files
```bash
rm -rf "$E/sessions/"
echo "Session files deleted: $(date)" >> "$E/cleanup.log"
```

---

## Step 12: Document Provenance (5 min)

### Capture Current Commit
```bash
cd "$W"
git log -1 --format="%H %ai %s" > "$E/witness-provenance.txt"
git diff --stat >> "$E/witness-provenance.txt"
```

### Record Environment
```bash
cat > "$E/execution-metadata.json" << EOF
{
  "schema": "witness-validation-metadata.v1",
  "executionDate": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "witnessCommit": "$(cd "$W" && git rev-parse HEAD)",
  "witnessVersion": "0.9.1",
  "juiceShopVersion": "v20.2.0",
  "juiceShopCommit": "5658473cf8814459bf89000ce373b20ed0b4eb37",
  "dockerEngine": "$(docker version --format '{{.Server.Version}}')",
  "operatingSystem": "$(uname -s) $(uname -r)",
  "nodeVersion": "$(node --version)",
  "evidenceKeyId": "witness-operator-2026-11",
  "evidencePublicKeyHash": "$(sha256sum D:/witness-keys/operator-evidence-2026-11.pub.pem | cut -d' ' -f1)"
}
EOF
```

---

## Success Criteria

✅ **All checks passed if:**
1. Wallet scan: Exit 0, verdict CONSISTENT
2. Catalog scan: Exit 10, verdict CONTRADICTION (Apple Juice price)
3. Replay: Exit 0, outcome "reproduced"
4. All verifications: `valid: true, authenticated: true`
5. Reports generated without errors
6. Environment restored to original state

---

## Troubleshooting

### Docker Not Running
```bash
# Windows: Start Docker Desktop from Start Menu
# Verify: docker version
```

### Grant Refused (Private IP)
```
ERROR: Authorization denied for private origin without --local
SOLUTION: Add --local flag to all commands (already in this runbook)
```

### Session Expired
```
ERROR: Grant expired at ...
SOLUTION: Regenerate grant (Step 1) and restart from Step 7
```

### Replay Not Reproduced (Exit 20)
```
POSSIBLE CAUSES:
1. Fault was not applied (Step 6) — check curl outputs
2. Proxy config reverted between scan and replay
3. Juice Shop restarted and lost seeded data

SOLUTION:
docker restart witness-juice-app-20261029
Wait 30 seconds for seed data to load
Re-run fault injection (Step 6)
Re-run catalog scan and replay (Steps 7-8)
```

### Evidence Signature Failed
```
ERROR: Signature verification failed
POSSIBLE CAUSES:
1. Wrong public key path
2. Bundle was modified after signing
3. Key ID mismatch

SOLUTION:
Verify key paths match SIGN variable
Re-run scan with correct --evidence-signing-key-id
```

---

## Output Artifacts

After successful execution, `$E/` contains:

**Authorization:**
- `grant.json` — 8-hour local grant
- `profiles.json` — persona → session mapping
- `sessions/` — DELETED per security protocol

**Contracts:**
- `truth-catalog.json` — 2 business truth checks
- `truth-wallet.json` — 1 authenticated check
- `declared-reads.json` — 6 allowed API endpoints

**Evidence Bundles:**
- `runs/wallet-scan/` — CONSISTENT finding bundle
- `runs/catalog-scan/` — CONTRADICTION finding bundle
- `runs/catalog-replay/` — Reproduction evidence

**Reports:**
- `report-wallet.md` — Claim verification (wallet)
- `report-catalog.md` — Claim verification + replay (catalog)
- `runs/*.log` — Execution logs with timing/coverage

**Verification:**
- `runs/verify-*.json` — Bundle authenticity proofs

**Provenance:**
- `execution-metadata.json` — Environment snapshot
- `witness-provenance.txt` — Git commit + diff
- `cleanup.log` — Session deletion timestamp

---

## Next Steps After Recertification

1. **Update website evidence:** Copy `report-*.md` to `docs/evidence/`
2. **Update benchmark status:** Mark "Current-main recertification" as ✅ PROVEN
3. **Run exploration mode:** Next scenario from benchmark-status.md
4. **Commit provenance:** Add execution-metadata.json to version control (NOT sessions!)

---

## Time Estimate Breakdown

- Environment verification: 10 min
- Authorization + session: 20 min
- Evidence keys + contracts: 7 min
- Preflight: 3 min
- Fault injection: 2 min
- Scan execution: 20 min
- Replay: 10 min
- Verification: 5 min
- Reports: 3 min
- Cleanup: 2 min
- Documentation: 5 min

**Total: ~87 minutes (~1.5 hours)**
**Contingency: +30 min for troubleshooting**

---

## Contact

**Blocked on:** Environment setup, Docker issues  
**Ask:** Owner (setup.sh, license.json location)

**Blocked on:** Evidence interpretation, verdict discrepancy  
**Escalate:** Product team (unexpected finding behavior)
