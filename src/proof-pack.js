import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadEvidencePublisherPublicKeys, loadEvidencePublisherSigner, signEvidenceManifest, verifyEvidenceManifestSignature } from './evidence-signing.js';
import { getGitRevisionHistory } from './repository.js';
import { loadLicensePublicKeys, resolveRepositoryUrl } from './license.js';

export const PROOF_PACK_SCHEMA = 'witness-proof-pack.v1';

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertString(value, name, max = 512) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new Error(name + ' must be a non-empty string.');
  }
  return value.trim();
}

function assertHexDigest(value, name) {
  const digest = assertString(value, name, 64);
  if (!/^[a-f0-9]{64}$/i.test(digest)) {
    throw new Error(name + ' must be a 64-character hexadecimal string.');
  }
  return digest.toLowerCase();
}

function assertPositiveInteger(value, name) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(name + ' must be a positive integer.');
  }
  return value;
}

/**
 * Create a Proof Pack from an evidence store directory
 * @param {string} evidenceStoreDir - Path to the evidence store
 * @param {Object} options - Proof pack options
 * @returns {Promise<Object>} The proof pack manifest
 */
export async function createProofPack(evidenceStoreDir, options = {}) {
  // Validate inputs
  assertString(evidenceStoreDir, 'evidenceStoreDir');
  
  // Load evidence bundle
  const evidenceDirPath = path.resolve(evidenceStoreDir);
  const manifestPath = path.join(evidenceDirPath, 'manifest.json');
  const evidencePath = path.join(evidenceDirPath, 'evidence.jsonl');
  
  // Check if evidence store exists
  try {
    await fs.access(evidenceDirPath);
  } catch (err) {
    throw new Error('Evidence store not found at: ' + evidenceStoreDir);
  }
  
  // Load and verify evidence bundle
  let manifest;
  try {
    const manifestRaw = await fs.readFile(manifestPath, 'utf8');
    manifest = JSON.parse(manifestRaw);
  } catch (err) {
    throw new Error('Failed to read or parse evidence manifest: ' + err.message);
  }
  
  let evidenceRaw;
  try {
    evidenceRaw = await fs.readFile(evidencePath, 'utf8');
  } catch (err) {
    throw new Error('Failed to read evidence file: ' + err.message);
  }
  
  // Verify evidence integrity (reuse existing verification logic)
  const lines = evidenceRaw.split('\n').filter(Boolean);
  let previous = '0'.repeat(64);
  const failures = [];
  
  for (const line of lines) {
    const entry = JSON.parse(line);
    if (entry.previousHash !== previous) {
      failures.push(`sequence ${entry.seq}: previous hash mismatch`);
    }
    const supplied = entry.hash;
    const unsigned = { ...entry };
    delete unsigned.hash;
    const calculated = sha256(canonical(unsigned));
    if (calculated !== supplied) {
      failures.push(`sequence ${entry.seq}: hash mismatch`);
    }
    previous = supplied;
  }
  
  if (manifest.entries !== lines.length) {
    failures.push('manifest entry count mismatch');
  }
  if (manifest.headHash !== previous) {
    failures.push('manifest head hash mismatch');
  }
  
  const evidenceSha256 = sha256(evidenceRaw);
  if (manifest.evidenceSha256 && manifest.evidenceSha256 !== evidenceSha256) {
    failures.push('manifest evidenceSha256 mismatch');
  }
  
  if (failures.length > 0) {
    throw new Error('Evidence bundle integrity check failed: ' + failures.join('; '));
  }
  
  // Gather provenance information
  const provenance = await gatherProvenanceInfo(evidenceStoreDir, options);
  
  // Create proof pack manifest
  const proofManifest = {
    schema: PROOF_PACK_SCHEMA,
    version: '1.0.0',
    createdAt: new Date().toISOString(),
    provenance: provenance,
    evidence: {
      schema: manifest.schema,
      entries: manifest.entries,
      headHash: manifest.headHash,
      evidenceSha256: manifest.evidenceSha256 || sha256(evidenceRaw),
      evidenceCount: lines.length
    },
    artifacts: await gatherArtifacts(evidenceDirPath, manifest, options),
    signature: null
  };
  
  // Sign the proof pack if signer is available
  try {
    const signer = await loadEvidencePublisherSigner();
    if (signer) {
      proofManifest.signature = signEvidenceManifest(proofManifest, { signer });
    }
  } catch (err) {
    // Signing is optional, continue without signature
    console.warn('Warning: Could not sign proof pack: ' + err.message);
  }
  
  return proofManifest;
}

/**
 * Gather provenance information for the proof pack
 * @param {string} evidenceStoreDir - Path to the evidence store
 * @param {Object} options - Options object
 * @returns {Promise<Object>} Provenance information
 */
async function gatherProvenanceInfo(evidenceStoreDir, options) {
  const provenance = {
    repository: {},
    tool: {
      name: 'WITNESS',
      version: '0.9.1' // This should ideally come from package.json
    },
    collection: {}
  };
  
  // Try to get repository information
  try {
    const repoUrl = await resolveRepositoryUrl(evidenceStoreDir);
    if (repoUrl) {
      provenance.repository.url = repoUrl;
    }
    
    // Try to get git revision
    const gitHistory = await getGitRevisionHistory(evidenceStoreDir);
    if (gitHistory && gitHistory.length > 0) {
      const latestCommit = gitHistory[0];
      provenance.repository.commit = {
        sha: latestCommit.id,
        message: latestCommit.message,
        author: latestCommit.author,
        date: latestCommit.date
      };
    }
  } catch (err) {
    // Repository info is optional
    console.warn('Warning: Could not gather repository provenance: ' + err.message);
  }
  
  // Add collection metadata
  provenance.collection.timestamp = new Date().toISOString();
  provenance.collection.host = process.hostname || 'unknown';
  
  // Add any custom provenance from options
  if (options.provenance) {
    Object.assign(provenance, options.provenance);
  }
  
  return provenance;
}

/**
 * Gather artifacts to include in the proof pack
 * @param {string} evidenceDirPath - Path to the evidence directory
 * @param {Object} manifest - Evidence manifest
 * @param {Object} options - Options object
 * @returns {Promise<Object>} Artifacts information
 */
async function gatherArtifacts(evidenceDirPath, manifest, options) {
  const artifacts = {
    evidence: {
      path: 'evidence.jsonl',
      hash: manifest.evidenceSha256 || '',
      size: 0
    },
    manifest: {
      path: 'manifest.json',
      hash: '',
      size: 0
    }
  };
  
  // Calculate hashes and sizes for core artifacts
  try {
    const evidencePath = path.join(evidenceDirPath, 'evidence.jsonl');
    const evidenceStat = await fs.stat(evidencePath);
    artifacts.evidence.size = evidenceStat.size;
    
    const manifestPath = path.join(evidenceDirPath, 'manifest.json');
    const manifestStat = await fs.stat(manifestPath);
    const manifestRaw = await fs.readFile(manifestPath, 'utf8');
    artifacts.manifest.hash = sha256(manifestRaw);
    artifacts.manifest.size = manifestStat.size;
  } catch (err) {
    throw new Error('Failed to read core evidence artifacts: ' + err.message);
  }
  
  // Add any additional artifacts specified in options
  if (options.additionalArtifacts && Array.isArray(options.additionalArtifacts)) {
    for (const artifact of options.additionalArtifacts) {
      if (artifact.path) {
        try {
          const artifactPath = path.isAbsolute(artifact.path)
            ? artifact.path
            : path.join(evidenceDirPath, artifact.path);
          const artifactStat = await fs.stat(artifactPath);
          const artifactRaw = await fs.readFile(artifactPath, 'utf8');

          artifacts[artifact.name || path.basename(artifact.path)] = {
            path: path.relative(evidenceDirPath, artifactPath),
            hash: sha256(artifactRaw),
            size: artifactStat.size
          };
        } catch (err) {
          throw new Error('Failed to process additional artifact ' + artifact.path + ': ' + err.message);
        }
      }
    }
  }
  
  return artifacts;
}

/**
 * Verify a proof pack
 * @param {Object} proofPack - The proof pack to verify
 * @param {Object} options - Verification options
 * @returns {Object} Verification result
 */
export async function verifyProofPack(proofPack, options = {}) {
  const result = {
    valid: false,
    schemaValid: false,
    provenanceValid: false,
    evidenceValid: false,
    artifactsValid: false,
    signatureValid: false,
    signaturePresent: false,
    failures: []
  };
  
  try {
    // Validate basic structure
    if (!proofPack || typeof proofPack !== 'object') {
      result.failures.push('Proof pack must be an object');
      return result;
    }
    
    // Validate schema
    if (!proofPack.schema || proofPack.schema !== PROOF_PACK_SCHEMA) {
      result.failures.push('Invalid or missing schema. Expected: ' + PROOF_PACK_SCHEMA);
      return result;
    }
    result.schemaValid = true;
    
    // Validate version (basic check)
    if (!proofPack.version || typeof proofPack.version !== 'string') {
      result.failures.push('Missing or invalid version');
      return result;
    }
    
    // Validate provenance
    if (!proofPack.provenance || typeof proofPack.provenance !== 'object') {
      result.failures.push('Missing or invalid provenance');
      return result;
    }
    result.provenanceValid = true;
    
    // Validate evidence section
    if (!proofPack.evidence || typeof proofPack.evidence !== 'object') {
      result.failures.push('Missing or invalid evidence section');
      return result;
    }
    
    const requiredEvidenceFields = ['schema', 'entries', 'headHash', 'evidenceSha256'];
    for (const field of requiredEvidenceFields) {
      if (proofPack.evidence[field] === undefined) {
        result.failures.push('Missing evidence field: ' + field);
        return result;
      }
    }
    
    // Validate evidence schema
    if (proofPack.evidence.schema !== 'witness-evidence.v1') {
      result.failures.push('Evidence schema must be witness-evidence.v1');
      return result;
    }
    
    result.evidenceValid = true;
    
    // Validate artifacts
    if (!proofPack.artifacts || typeof proofPack.artifacts !== 'object') {
      result.failures.push('Missing or invalid artifacts section');
      return result;
    }
    
    // Check that required artifacts exist
    if (!proofPack.artifacts.evidence || !proofPack.artifacts.manifest) {
      result.failures.push('Missing required artifacts: evidence or manifest');
      return result;
    }
    
    result.artifactsValid = true;
    
    // Check signature
    result.signaturePresent = !!proofPack.signature;
    if (proofPack.signature) {
      try {
        const publicKeys = await loadEvidencePublisherPublicKeys({
          kid: proofPack.signature.kid
        });
        const signatureResult = verifyEvidenceManifestSignature(proofPack, { publicKeys });
        result.signatureValid = signatureResult.valid;
        if (!result.signatureValid) {
          result.failures.push('Invalid signature: ' + (signatureResult.reason || 'unknown'));
        }
      } catch (err) {
        result.failures.push('Signature verification failed: ' + err.message);
        result.signatureValid = false;
      }
    } else if (options.requireSignature) {
      result.failures.push('Signature required but not present');
    }
    
    // If we got here without failures, the pack is valid
    result.valid = result.failures.length === 0;
    
    return result;
  } catch (err) {
    result.failures.push('Unexpected error during verification: ' + err.message);
    return result;
  }
}

/**
 * Write a proof pack to disk
 * @param {Object} proofPack - The proof pack to write
 * @param {string} outputDir - Directory to write the proof pack to
 * @returns {Promise<void>}
 */
export async function writeProofPack(proofPack, outputDir) {
  // Validate proof pack first
  const validation = await verifyProofPack(proofPack);
  if (!validation.valid) {
    throw new Error('Cannot write invalid proof pack: ' + validation.failures.join('; '));
  }
  
  // Create output directory
  await fs.mkdir(outputDir, { recursive: true });
  
  // Write manifest
  const manifestPath = path.join(outputDir, 'manifest.json');
  await fs.writeFile(manifestPath, JSON.stringify(proofPack, null, 2));
  
  // Note: Artifacts are expected to already be in place or linked
  // This function writes the manifest; artifacts should be copied separately
  // or the proof pack should reference existing files
  
  return manifestPath;
}

/**
 * Read a proof pack from disk
 * @param {string} proofPackDir - Directory containing the proof pack
 * @returns {Promise<Object>} The proof pack
 */
export async function readProofPack(proofPackDir) {
  const manifestPath = path.join(proofPackDir, 'manifest.json');
  
  try {
    const manifestRaw = await fs.readFile(manifestPath, 'utf8');
    const proofPack = JSON.parse(manifestRaw);
    return proofPack;
  } catch (err) {
    throw new Error('Failed to read proof pack from ' + proofPackDir + ': ' + err.message);
  }
}
