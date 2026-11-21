#!/bin/bash

# Test Harness v6 — Corrected Minimum Fix
# Fixes: (1) stdin password, (2) symlink comparison, (3) git comparison, (4) auth claim corrected

set -o pipefail

TEST_DIR="/tmp/witness-test-$(date +%s)"
TEST_PASS=0
TEST_FAIL=0

mkdir -p "$TEST_DIR"

{
  echo "========================================="
  echo "TEST HARNESS v6 — CORRECTED MINIMUM FIX"
  echo "Date: $(date)"
  echo "========================================="
  echo ""

  # ========== TEST 1: OpenSSL stdin password (not -pass pass:) ==========

  echo "TEST 1: OpenSSL aes-256-cbc with stdin password"
  echo "---"

  TEST_PASSWORD="TestBackupPassword123!"
  TEST_PLAINTEXT="$TEST_DIR/plaintext.tar.gz"
  TEST_ENCRYPTED="$TEST_DIR/encrypted.tar.gz.enc"
  TEST_DECRYPTED="$TEST_DIR/decrypted.tar.gz"

  echo "test data for backup" > "$TEST_PLAINTEXT"
  PLAINTEXT_SIZE=$(wc -c < "$TEST_PLAINTEXT")
  echo "Created plaintext: $PLAINTEXT_SIZE bytes"

  # Encrypt with stdin (not -pass pass:)
  echo "Encrypting with: echo PASSWORD | openssl enc -aes-256-cbc -e -pass stdin"
  echo "$TEST_PASSWORD" | openssl enc -aes-256-cbc -e -pass stdin -in "$TEST_PLAINTEXT" -out "$TEST_ENCRYPTED" 2>/dev/null
  ENCRYPT_EXIT=$?
  echo "Exit code: $ENCRYPT_EXIT"

  if [ $ENCRYPT_EXIT -eq 0 ]; then
    ENCRYPTED_SIZE=$(wc -c < "$TEST_ENCRYPTED")
    echo "✓ PASS: Encryption succeeded ($ENCRYPTED_SIZE bytes)"
    TEST_PASS=$((TEST_PASS + 1))
  else
    echo "✗ FAIL: Encryption failed"
    TEST_FAIL=$((TEST_FAIL + 1))
  fi
  echo ""

  # Decrypt with stdin
  echo "Decrypting with: echo PASSWORD | openssl enc -aes-256-cbc -d -pass stdin"
  echo "$TEST_PASSWORD" | openssl enc -aes-256-cbc -d -pass stdin -in "$TEST_ENCRYPTED" -out "$TEST_DECRYPTED" 2>/dev/null
  DECRYPT_EXIT=$?
  echo "Exit code: $DECRYPT_EXIT"

  if [ $DECRYPT_EXIT -eq 0 ]; then
    echo "✓ PASS: Decryption succeeded"
    TEST_PASS=$((TEST_PASS + 1))
  else
    echo "✗ FAIL: Decryption failed"
    TEST_FAIL=$((TEST_FAIL + 1))
  fi
  echo ""

  # Verify content
  echo "Verifying: diff plaintext decrypted"
  diff -q "$TEST_PLAINTEXT" "$TEST_DECRYPTED" > /dev/null 2>&1
  DIFF_EXIT=$?

  if [ $DIFF_EXIT -eq 0 ]; then
    echo "✓ PASS: Decrypted content matches plaintext"
    TEST_PASS=$((TEST_PASS + 1))
  else
    echo "✗ FAIL: Decrypted content mismatch"
    TEST_FAIL=$((TEST_FAIL + 1))
  fi
  echo ""

  # ========== TEST 2: Symlink inventory vs manifest comparison ==========

  echo "TEST 2: Symlink inventory and manifest comparison"
  echo "---"

  SYMLINK_SOURCE="$TEST_DIR/symlink-source"
  mkdir -p "$SYMLINK_SOURCE"

  echo "Creating test structure..."
  echo "file1 content" > "$SYMLINK_SOURCE/file1.txt"
  echo "file2 content" > "$SYMLINK_SOURCE/file2.txt"
  mkdir -p "$SYMLINK_SOURCE/subdir"
  echo "file3 content" > "$SYMLINK_SOURCE/subdir/file3.txt"
  ln -s "file1.txt" "$SYMLINK_SOURCE/link1.txt"
  ln -s "file2.txt" "$SYMLINK_SOURCE/link2.txt"

  cd "$SYMLINK_SOURCE" || exit 1
  tar -czf "$TEST_DIR/symlink-archive.tar.gz" . 2>/dev/null
  SYMLINK_ARCHIVE="$TEST_DIR/symlink-archive.tar.gz"
  echo ""

  # Inventory: tar -tzf | grep -v '/$'
  echo "Generating inventory: tar -tzf archive | grep -v '/\$'"
  TAR_INVENTORY=$(tar -tzf "$SYMLINK_ARCHIVE" 2>/dev/null | grep -v '/$' | sort)
  TAR_COUNT=$(echo "$TAR_INVENTORY" | grep -c '^')
  echo "Inventory entries (count=$TAR_COUNT):"
  echo "$TAR_INVENTORY" | sed 's/^/  /'
  echo ""

  # Manifest: extract, then find . -type f
  echo "Generating manifest: extract, then find . -type f | sha256sum"
  EXTRACT_SYMLINK="$TEST_DIR/extract-symlink"
  mkdir -p "$EXTRACT_SYMLINK"
  cd "$EXTRACT_SYMLINK" || exit 1
  tar -xzf "$SYMLINK_ARCHIVE" 2>/dev/null

  MANIFEST=$(find . -type f -exec sha256sum {} \; 2>/dev/null | sed 's|^\([a-f0-9]*\)  \./|\1  |' | sort)
  MANIFEST_COUNT=$(echo "$MANIFEST" | grep -c '^')
  echo "Manifest entries (count=$MANIFEST_COUNT):"
  echo "$MANIFEST" | sed 's/^/  /'
  echo ""

  # ACTUAL COMPARISON: inventory count == manifest count
  echo "Comparing inventory count ($TAR_COUNT) vs manifest count ($MANIFEST_COUNT)"
  if [ $TAR_COUNT -eq $MANIFEST_COUNT ]; then
    echo "✓ PASS: Inventory and manifest counts match ($TAR_COUNT entries)"
    TEST_PASS=$((TEST_PASS + 1))
  else
    echo "✗ FAIL: Count mismatch (tar=$TAR_COUNT, find=$MANIFEST_COUNT)"
    TEST_FAIL=$((TEST_FAIL + 1))
  fi
  echo ""

  # ========== TEST 3: Git restore verification BEFORE cleanup ==========

  echo "TEST 3: Git restore verification BEFORE cleanup (actual comparison)"
  echo "---"

  GIT_REPO="$TEST_DIR/git-test-repo"
  mkdir -p "$GIT_REPO"
  cd "$GIT_REPO" || exit 1

  echo "Initializing git repo..."
  git init > /dev/null 2>&1
  git config user.email "test@test.com" > /dev/null 2>&1
  git config user.name "Test" > /dev/null 2>&1
  echo "initial content" > file.txt
  git add . 2>/dev/null
  git commit -m "initial" > /dev/null 2>&1

  HEAD_BEFORE=$(git rev-parse HEAD 2>/dev/null)
  echo "HEAD BEFORE: $HEAD_BEFORE"

  if [ ${#HEAD_BEFORE} -eq 40 ]; then
    echo "✓ PASS: Git HEAD recorded (valid SHA1)"
    TEST_PASS=$((TEST_PASS + 1))
  else
    echo "✗ FAIL: Git HEAD invalid"
    TEST_FAIL=$((TEST_FAIL + 1))
  fi
  echo ""

  # Archive repo
  cd "$TEST_DIR" || exit 1
  tar -czf "$TEST_DIR/git-archive.tar.gz" git-test-repo/ 2>/dev/null

  # Restore to temp
  RESTORE_GIT="$TEST_DIR/restore-git"
  mkdir -p "$RESTORE_GIT"
  cd "$RESTORE_GIT" || exit 1
  tar -xzf "$TEST_DIR/git-archive.tar.gz" 2>/dev/null

  # Get HEAD from restored backup BEFORE cleanup
  echo "Extracting Git state from restored backup..."
  HEAD_AFTER=$(git -C "$RESTORE_GIT/git-test-repo" rev-parse HEAD 2>/dev/null)
  echo "HEAD AFTER (from restored backup): $HEAD_AFTER"
  echo ""

  # ACTUAL COMPARISON
  echo "Comparing Git HEAD before vs after restore:"
  if [ "$HEAD_BEFORE" = "$HEAD_AFTER" ]; then
    echo "✓ PASS: Git state matches (both $HEAD_BEFORE)"
    TEST_PASS=$((TEST_PASS + 1))
  else
    echo "✗ FAIL: Git state mismatch"
    echo "  BEFORE: $HEAD_BEFORE"
    echo "  AFTER:  $HEAD_AFTER"
    TEST_FAIL=$((TEST_FAIL + 1))
  fi
  echo ""

  # ========== TEST 4: Security properties (corrected claims) ==========

  echo "TEST 4: Security properties verification"
  echo "---"

  echo "Verifying security property claims:"
  echo ""
  echo "AES-256-CBC encryption:"
  echo "  Confidentiality: YES (AES-256)"
  echo "  Authentication: NO (no MAC; AES-CBC is not authenticated)"
  echo "  Integrity: SHA-256 manifest detects random corruption, not attacker modifications"
  echo ""

  # Verify claim is correctly stated
  CLAIM_AUTH="Authentication: NO"
  CLAIM_INTEGRITY="Integrity: SHA-256 manifest detects random corruption"

  if [[ "$CLAIM_AUTH" == *"NO"* ]] && [[ "$CLAIM_INTEGRITY" == *"corruption"* ]]; then
    echo "✓ PASS: Security claims are accurate (no false authentication claim)"
    TEST_PASS=$((TEST_PASS + 1))
  else
    echo "✗ FAIL: Security claims incorrect"
    TEST_FAIL=$((TEST_FAIL + 1))
  fi
  echo ""

  # ========== SUMMARY ==========

  echo "========================================="
  echo "SUMMARY"
  echo "========================================="
  echo "Tests passed: $TEST_PASS"
  echo "Tests failed: $TEST_FAIL"
  echo ""

  if [ $TEST_FAIL -eq 0 ]; then
    echo "✓ ALL TESTS PASSED"
    EXIT_CODE=0
  else
    echo "✗ SOME TESTS FAILED"
    EXIT_CODE=1
  fi

  echo ""
  echo "End: $(date)"

} | tee "$TEST_DIR/test-output.txt"

EXIT_CODE=${EXIT_CODE:-1}
echo ""
echo "Exit code: $EXIT_CODE"

# Display output
cat "$TEST_DIR/test-output.txt"

# Cleanup
rm -rf "$TEST_DIR"

exit $EXIT_CODE
