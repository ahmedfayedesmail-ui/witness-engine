#!/bin/bash
set -e
DIR=$(mktemp -d)
echo "Working in $DIR"
cd "$DIR"

# Generate key pair
echo "Generating Ed25519 key pair..."
node -e "
const crypto = require('crypto');
const keyPair = crypto.generateKeyPairSync('ed25519');
const privateKey = keyPair.privateKey;
const publicKey = keyPair.publicKey;
// Export public key in PEM format
const publicKeyPEM = publicKey.export({type: 'spki', format: 'pem'});
require('fs').writeFileSync('private_key.pem', privateKey.export({type: 'pkcs8', format: 'pem'}));
require('fs').writeFileSync('public_key.pem', publicKeyPEM);
console.log('Key pair generated');
"

# Create a signed evidence bundle
echo "Creating signed evidence bundle..."
node -e "
const fs = require('fs');
const { signEvidenceManifest } = require('/workspaces/witness-engine/src/evidence-signing.js');
const crypto = require('crypto');
// Load the private key
const privateKey = fs.readFileSync('private_key.pem', 'utf8');
// Create evidence.jsonl (empty)
fs.writeFileSync('evidence.jsonl', '');
console.log('Evidence.jsonl created');
// Create result.json (empty)
fs.writeFileSync('result.json', '');
console.log('result.json created');
// Compute evidence digest
const evidenceRaw = fs.readFileSync('evidence.jsonl', 'utf8');
const evidenceSha256 = crypto.createHash('sha256').update(evidenceRaw).digest('hex');
// Compute result digest
const resultRaw = fs.readFileSync('result.json', 'utf8');
const resultSha256 = crypto.createHash('sha256').update(resultRaw).digest('hex');
// Create a minimal manifest
const manifest = {
  schema: 'witness-evidence.v1',
  createdAt: new Date().toISOString(),
  meta: { test: 'test' },
  entries: 0,
  headHash: '0'.repeat(64),
  evidenceSha256: evidenceSha256,
  resultSha256: resultSha256
};
// Sign the manifest with kid 'test-key'
const signature = signEvidenceManifest(manifest, { privateKey, kid: 'test-key' });
// Write the manifest.json
fs.writeFileSync('manifest.json', JSON.stringify({ ...manifest, publisherSignature: signature }, null, 2));
// Write empty evidence.jsonl (already done)
// Write empty result.json (already done)
console.log('Evidence bundle created');
"

# Create public key file for verification (JSON mapping kid to PEM)
echo "Creating public key file for verification..."
node -e "
const fs = require('fs');
const publicKeyPEM = fs.readFileSync('public_key.pem', 'utf8');
const publicKeyJSON = { 'test-key': publicKeyPEM };
fs.writeFileSync('publickey.json', JSON.stringify(publicKeyJSON, null, 2));
console.log('Public key file created');
"

# Create baseline, current-result, changed-files files
echo "Creating baseline, current-result, changed-files..."
echo '{}' > baseline.json
echo '{}' > current-result.json
echo '' > changed-files.txt

# Create causal bridge file showing no change in outcome (refuting evidence)
echo "Creating causal bridge file..."
cat > causalbridge.json << 'EOF'
{
  "status": "historical-and-counterfactual-aligned",
  "historicalAlignment": {
    "transitionObserved": true,
    "baselineMatchesHistoricalGood": true,
    "counterfactualMatchesHistoricalBad": true,
    "aligned": true,
    "historicalPlanId": "test-plan",
    "goodRevision": "abc123",
    "badRevision": "def456"
  },
  "boundedSafeIntervention": true,
  "comparison": {
    "changedOutcome": false,
    "causalSupport": false,
    "evidenceLevel": "observed"
  }
}
EOF

# Run the investigate command
echo "Running witness proof investigate..."
node /workspaces/witness-engine/bin/witness.js proof investigate \
  --evidence-dir . \
  --question 'Is there a behavioral regression?' \
  --baseline baseline.json \
  --current-result current-result.json \
  --changed-files changed-files.txt \
  --evidence-public-key publickey.json \
  --causal-bridge causalbridge.json \
  --output investigation.json

# Check the output
echo "Investigation output:"
cat investigation.json

# Check if classification is REFUTED
CLASSIFICATION=$(node -e "console.log(JSON.parse(require('fs').readFileSync('investigation.json', 'utf8')).outcome.classification)")
if [ "$CLASSIFICATION" = "REFUTED" ]; then
  echo "SUCCESS: Classification is REFUTED"
else
  echo "FAILURE: Classification is $CLASSIFICATION, expected REFUTED"
  exit 1
fi