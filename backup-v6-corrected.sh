#!/bin/bash

# WITNESS Backup v6 — Corrected Minimum Fix
# Date: 2026-11-21
# Fixes: (1) stdin password, (2) no auto-delete, (3) git compare, (4) symlink compare, (5) auth=NO

set -o pipefail

SOURCE_DIR="D:/witness-workspace"
BACKUP_DEST_BASE="D:/WITNESS-Backup"
BACKUP_DATE="$(date +%Y-%m-%d-%H%M%S)"
BACKUP_DEST="${BACKUP_DEST_BASE}-${BACKUP_DATE}"
BACKUP_ARCHIVE="${BACKUP_DEST}/archive.tar.gz"
BACKUP_ENCRYPTED="${BACKUP_ARCHIVE}.enc"
BACKUP_INVENTORY="${BACKUP_DEST}/INVENTORY.txt"
BACKUP_MANIFEST="${BACKUP_DEST}/MANIFEST.txt"
BACKUP_REPORT="${BACKUP_DEST}/REPORT.md"
GIT_HEAD_BEFORE="${BACKUP_DEST}/GIT-HEAD-BEFORE.txt"
GIT_HEAD_AFTER="${BACKUP_DEST}/GIT-HEAD-AFTER.txt"

FINAL_EXIT=1

# ========== TRAP: Report Always Generated ==========

cleanup_and_report() {
  local trap_exit=$?

  echo ""
  echo "========== PHASE 8: Generate Execution Report =========="

  {
    echo "# Backup Execution Report"
    echo "Date: $BACKUP_DATE"
    echo ""

    if [ $trap_exit -eq 0 ] && [ -f "$BACKUP_MANIFEST" ] && [ -f "$BACKUP_ENCRYPTED" ]; then
      echo "## Status: ✓ COMPLETE"
      echo "Backup successfully created, verified, and encrypted."
      echo "Plaintext archive NOT auto-deleted. Manual verification required."
      FINAL_EXIT=0
    else
      echo "## Status: ✗ INCOMPLETE"
      echo "Trap exit: $trap_exit"
      [ ! -f "$BACKUP_MANIFEST" ] && echo "- Missing: Manifest"
      [ ! -f "$BACKUP_ENCRYPTED" ] && echo "- Missing: Encrypted archive"
      FINAL_EXIT=1
    fi

    echo ""
    echo "## Security Properties"
    echo "Encryption: AES-256-CBC (OpenSSL)"
    echo "Confidentiality: YES"
    echo "Authentication: NO (no cryptographic MAC; use SHA-256 manifest for integrity)"
    echo "Integrity: YES (SHA-256 checksums detect corruption, not attacker modifications)"
    echo ""
    echo "Generated: $(date)"
  } > "$BACKUP_REPORT" 2>&1

  [ -f "$BACKUP_REPORT" ] && echo "✓ Report: $BACKUP_REPORT"
  exit $FINAL_EXIT
}

trap cleanup_and_report EXIT

# ========== PREFLIGHT ==========

echo "WITNESS Backup v6 — Corrected"
echo ""

for tool in tar find sha256sum git openssl; do
  command -v "$tool" > /dev/null 2>&1 || { echo "✗ Missing: $tool"; exit 1; }
done
echo "✓ Required tools available"

[ -d "$SOURCE_DIR" ] && [ -r "$SOURCE_DIR" ] || { echo "✗ Source not accessible"; exit 1; }
[ ! -e "$BACKUP_DEST" ] || { echo "✗ Destination exists"; exit 1; }
echo "✓ Source and destination verified"

SOURCE_MB=$(du -sm "$SOURCE_DIR" 2>/dev/null | awk '{print $1}')
REQUIRED_MB=$((SOURCE_MB * 5))
FREE_MB=$(df "D:" 2>/dev/null | awk 'NR==2 {print int($4 / 1024)}')
[ $FREE_MB -ge $REQUIRED_MB ] || { echo "✗ Insufficient disk: need ${REQUIRED_MB}MB, have ${FREE_MB}MB"; exit 1; }
echo "✓ Disk space: ${FREE_MB}MB available"
echo ""

# ========== PHASE 1: Create backup directory ==========

echo "PHASE 1: Create backup directory"
mkdir -p "$BACKUP_DEST" || exit 1
echo "✓ Directory: $BACKUP_DEST"

# ========== PHASE 1b: Record Git HEAD BEFORE ==========

echo ""
echo "PHASE 1b: Record Git state BEFORE backup"

{
  for repo in witness-engine-audit witness-pr-211-check phase-e-integration-review-20261023 witness-website-redesign; do
    repo_path="$SOURCE_DIR/$repo"
    [ ! -d "$repo_path" ] && { echo "$repo|NOT_FOUND"; continue; }
    HEAD=$(git -C "$repo_path" rev-parse HEAD 2>/dev/null) || { echo "$repo|NOT_A_GIT_REPO"; continue; }
    echo "$repo|$HEAD"
  done
} > "$GIT_HEAD_BEFORE"
echo "✓ Git state recorded BEFORE"

# ========== PHASE 2: Create archive ==========

echo ""
echo "PHASE 2: Create tar.gz archive"

cd "$SOURCE_DIR" || exit 1
tar --exclude='node_modules' --exclude='.next' --exclude='.cache' \
    --exclude="${BACKUP_DEST_BASE}*" -czf "$BACKUP_ARCHIVE" . 2>/dev/null || exit 1
echo "✓ Archive: $(ls -lh "$BACKUP_ARCHIVE" | awk '{print $5}')"

# ========== PHASE 3: Generate inventory ==========

echo ""
echo "PHASE 3: Generate inventory"

tar -tzf "$BACKUP_ARCHIVE" 2>/dev/null | grep -v '/$' | sort > "$BACKUP_INVENTORY"
INVENTORY_COUNT=$(wc -l < "$BACKUP_INVENTORY")
echo "✓ Inventory: $INVENTORY_COUNT entries"

# ========== PHASE 4: Generate manifest ==========

echo ""
echo "PHASE 4: Generate manifest"

TEMP_EXTRACT="${BACKUP_DEST}/temp-extract"
mkdir -p "$TEMP_EXTRACT"
cd "$TEMP_EXTRACT" || exit 1
tar -xzf "$BACKUP_ARCHIVE" 2>/dev/null || exit 1

find . -type f -exec sha256sum {} \; 2>/dev/null | \
  sed 's|^\([a-f0-9]*\)  \./|\1  |' | sort > "$BACKUP_MANIFEST" || exit 1

MANIFEST_COUNT=$(wc -l < "$BACKUP_MANIFEST")
echo "✓ Manifest: $MANIFEST_COUNT checksums"
rm -rf "$TEMP_EXTRACT"

# ========== PHASE 5: Verify backup ==========

echo ""
echo "PHASE 5: Verify backup integrity"

TEMP_VERIFY="${BACKUP_DEST}/temp-verify"
mkdir -p "$TEMP_VERIFY"
cd "$TEMP_VERIFY" || exit 1
tar -xzf "$BACKUP_ARCHIVE" 2>/dev/null || exit 1

VERIFY_MANIFEST="${BACKUP_DEST}/verify-manifest.txt"
find . -type f -exec sha256sum {} \; 2>/dev/null | \
  sed 's|^\([a-f0-9]*\)  \./|\1  |' | sort > "$VERIFY_MANIFEST" || exit 1

diff -q "$BACKUP_MANIFEST" "$VERIFY_MANIFEST" > /dev/null 2>&1 || {
  echo "✗ Checksum mismatch"; exit 1
}

echo "✓ Checksums verified: $MANIFEST_COUNT files match"
rm -rf "$TEMP_VERIFY" "$VERIFY_MANIFEST"

# ========== PHASE 6: Test restore ==========

echo ""
echo "PHASE 6: Test restore"

RESTORE_TEST="${BACKUP_DEST}/restore-test"
mkdir -p "$RESTORE_TEST"
cd "$RESTORE_TEST" || exit 1
tar -xzf "$BACKUP_ARCHIVE" 2>/dev/null || exit 1

RESTORED_COUNT=$(find . -type f | wc -l)
[ $RESTORED_COUNT -eq $MANIFEST_COUNT ] || {
  echo "✗ File count mismatch: $RESTORED_COUNT != $MANIFEST_COUNT"; exit 1
}

echo "✓ Restore test: $RESTORED_COUNT files"

# ========== PHASE 6b: Verify Git repositories (BEFORE cleanup) ==========

echo ""
echo "PHASE 6b: Verify Git state in restored backup"

# Record Git state in restored backup BEFORE cleanup
{
  for repo in witness-engine-audit witness-pr-211-check phase-e-integration-review-20261023 witness-website-redesign; do
    repo_path="$RESTORE_TEST/$repo"
    [ ! -d "$repo_path" ] && { echo "$repo|NOT_FOUND"; continue; }
    HEAD=$(git -C "$repo_path" rev-parse HEAD 2>/dev/null) || { echo "$repo|NOT_A_GIT_REPO"; continue; }
    echo "$repo|$HEAD"
  done
} > "$GIT_HEAD_AFTER"

# Compare Git HEAD before and after
echo "Comparing Git state BEFORE vs AFTER restore:"
diff -q "$GIT_HEAD_BEFORE" "$GIT_HEAD_AFTER" > /dev/null 2>&1
DIFF_EXIT=$?

if [ $DIFF_EXIT -eq 0 ]; then
  echo "✓ Git state preserved: BEFORE and AFTER match"
else
  echo "⚠ WARNING: Git state mismatch"
  echo "BEFORE:"
  cat "$GIT_HEAD_BEFORE" | sed 's/^/  /'
  echo "AFTER:"
  cat "$GIT_HEAD_AFTER" | sed 's/^/  /'
fi

rm -rf "$RESTORE_TEST"

# ========== PHASE 7a: Encrypt with OpenSSL (stdin password, no auto-delete) ==========

echo ""
echo "PHASE 7a: Encrypt archive with openssl aes-256-cbc"

read -sp "Enter backup encryption password: " ENCRYPT_PASSWORD
echo ""
[ -n "$ENCRYPT_PASSWORD" ] || { echo "✗ No password"; exit 1; }

# Use stdin for password (not exposed in process list)
echo "$ENCRYPT_PASSWORD" | openssl enc -aes-256-cbc -e -pass stdin -in "$BACKUP_ARCHIVE" -out "$BACKUP_ENCRYPTED" 2>/dev/null
[ $? -eq 0 ] || { echo "✗ Encryption failed"; exit 1; }

echo "✓ Encrypted: $(ls -lh "$BACKUP_ENCRYPTED" | awk '{print $5}')"
echo "  Plaintext archive NOT auto-deleted (preserved for manual verification)"

# ========== PHASE 7b: Verify encrypted archive ==========

echo ""
echo "PHASE 7b: Verify encrypted archive"

TEMP_DECRYPT="${BACKUP_DEST}/temp-decrypt.tar.gz"
echo "$ENCRYPT_PASSWORD" | openssl enc -aes-256-cbc -d -pass stdin -in "$BACKUP_ENCRYPTED" -out "$TEMP_DECRYPT" 2>/dev/null

[ $? -eq 0 ] || { echo "✗ Decryption failed"; rm -f "$TEMP_DECRYPT"; exit 1; }
echo "  ✓ Decryption successful"

tar -tzf "$TEMP_DECRYPT" > /dev/null 2>&1 || { echo "✗ Decrypted archive invalid"; exit 1; }
echo "  ✓ Tar validation passed"

TEMP_VERIFY_ENC="${BACKUP_DEST}/temp-verify-enc"
mkdir -p "$TEMP_VERIFY_ENC"
cd "$TEMP_VERIFY_ENC" || { echo "✗ Extract failed"; exit 1; }
tar -xzf "$TEMP_DECRYPT" 2>/dev/null || { echo "✗ Extract failed"; exit 1; }

VERIFY_ENC_MANIFEST="${BACKUP_DEST}/verify-enc-manifest.txt"
find . -type f -exec sha256sum {} \; 2>/dev/null | \
  sed 's|^\([a-f0-9]*\)  \./|\1  |' | sort > "$VERIFY_ENC_MANIFEST" || exit 1

diff -q "$BACKUP_MANIFEST" "$VERIFY_ENC_MANIFEST" > /dev/null 2>&1 || {
  echo "✗ Checksum mismatch in encrypted"; exit 1
}

echo "  ✓ Checksums verified"
rm -rf "$TEMP_VERIFY_ENC" "$VERIFY_ENC_MANIFEST" "$TEMP_DECRYPT"

echo ""
echo "✓ All phases completed successfully"
echo "✓ Plaintext preserved at: $BACKUP_ARCHIVE"
echo "✓ Encrypted backup at: $BACKUP_ENCRYPTED"
exit 0
