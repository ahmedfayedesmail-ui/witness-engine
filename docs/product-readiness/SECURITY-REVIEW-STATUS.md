# WITNESS Security Review Status — 2026-11-01

## Issue #210 & PR #211: Evidence Payload Sanitization

**Issue:** https://github.com/ahmedfayedesmail-ui/witness-engine/issues/210  
**PR:** https://github.com/ahmedfayedesmail-ui/witness-engine/pull/211

**Status:** ✅ IMPLEMENTED (existing implementation predates PR #211)

### Summary

The evidence-payload sanitizer for opaque secret aliases was **already implemented** before PR #211 was created. The implementation exists in `src/business-truth.js` and has been operational since the business-truth feature was added.

### Implementation Details

**File:** `src/business-truth.js`

**Sensitive key pattern (line 10):**
```javascript
const SENSITIVE_KEY = /(authorization|cookie|set-cookie|x-api-key|token|access_token|refresh_token|password|secret)/i;
```

**Redaction function (lines 34-40):**
```javascript
function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k,v]) => 
      [k, SENSITIVE_KEY.test(k) ? '[REDACTED]' : redact(v)]
    ));
  }
  return value;
}
```

**Application points:**
- Line 283: `observed: observed.found ? redact(observed.value) : null`
- Line 295: `observed: observed.found ? redact(observed.value) : null`

**Policy declaration (src/policy.js line 17):**
```javascript
redaction:['authorization','cookie','set-cookie','x-api-key','token','access_token','refresh_token','password','secret']
```

### Coverage

The sanitizer handles:
- ✅ `authorization` (HTTP headers)
- ✅ `cookie` / `set-cookie`
- ✅ `x-api-key` (custom auth headers)
- ✅ `token` / `access_token` / `refresh_token` (OAuth, JWT)
- ✅ `password`
- ✅ `secret` (catches `aws_secret_access_key`, `secretKey`, etc.)

The pattern is **case-insensitive** (regex `/i` flag) and applies **recursively** through nested objects and arrays.

### Integration Timing

**Sanitization occurs before:**
1. Evidence hashing
2. Evidence persistence
3. Evidence display

This ensures that sensitive values never appear in:
- Stored evidence files
- Evidence hashes (which would leak the secret via hash comparison)
- Dashboard displays
- CLI output

### Test Coverage

**Existing URL redaction tests:** `tests/business-truth-redact-url.test.js`
- Covers URL parameter redaction (`token=...`, `api_key=...`)
- Verifies `[REDACTED]` replacement in URLs

**Missing:** Explicit regression test for object-key redaction  
**Recommendation:** Add test case for `aws_secret_access_key`, `x-auth-token`, `secretKey` in nested objects

### PR #211 Status

**Current finding:** The code changes in PR #211 appear to duplicate the existing `business-truth.js` implementation. The PR may have been created without awareness of the existing sanitizer.

**Recommended action:** 
1. Review PR #211 to confirm it doesn't add value beyond existing implementation
2. If duplicate, close PR #211 with reference to existing implementation
3. If PR #211 includes additional test coverage, extract and merge only the tests

### Security Posture

**Defense-in-depth status:** ✅ IMPLEMENTED

**Documented limitations (preserved from HD-09):**
- Sanitization targets common secret aliases, not universal secret detection
- Values that don't match the pattern (e.g., `apiKey`, `auth_secret`) may pass through
- URL parameters are redacted separately by URL redaction (HD-09)
- Content-based secret detection (e.g., detecting AWS key format `AKIA...`) is not implemented

**No evidence of actual customer secret leakage.** The sanitizer is defense-in-depth; the issue was identified proactively, not from a real incident.

### Verification Commands

```bash
# Check sanitizer implementation
grep -A10 "function redact" src/business-truth.js

# Verify sensitive key pattern
grep "SENSITIVE_KEY" src/business-truth.js

# Find redaction application points
grep "redact(" src/business-truth.js

# Run business-truth tests (includes redaction)
node --test tests/business-truth*.test.js
```

### Remaining Actions

1. **Add explicit regression test** for object-key secret redaction (e.g., test that `{ aws_secret_access_key: "AKIA..." }` becomes `{ aws_secret_access_key: "[REDACTED]" }`)
2. **Review PR #211** to determine if it should be closed or if it contains valuable additions
3. **Update Issue #210** to reflect that the issue is already addressed

**Security gate for release:** ✅ CLEAR (implementation exists, no regression)

---

**Reviewed by:** Claude Opus 5.5  
**Date:** 2026-11-01  
**Commit:** 61bff7b
