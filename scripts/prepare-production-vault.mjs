import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(process.cwd());
const envFile = path.join(root, '.env.production');
const templateFile = path.join(root, '.env.production.example');
const vaultDir = path.join(root, '.witness-vault');
const vaultReadme = path.join(vaultDir, 'README.txt');
const authorityKeyPath = path.join(vaultDir, 'authority-private.pem');

await fs.mkdir(vaultDir, { recursive: true });
try { await fs.access(templateFile); } catch {
  throw new Error('Missing .env.production.example; run this command from the WITNESS repository root.');
}

let envCreated = false;
try { await fs.access(envFile); } catch {
  const template = await fs.readFile(templateFile, 'utf8');
  await fs.writeFile(envFile, template, { mode: 0o600 });
  envCreated = true;
}

const readme = [
  'WITNESS production secret vault (LOCAL PREPARATION ONLY)',
  '',
  'Never commit this directory.',
  'Store the production Authority Ed25519 private key at:',
  `  ${authorityKeyPath}`,
  '',
  'Provider secrets do not need to be stored here when the production platform provides a secret manager.',
  'For Vercel, use production Environment Variables / Secrets rather than committing .env.production.',
  'On Vercel the Authority key itself is the Secret WITNESS_AUTHORITY_KEY_PEM, stored from this file:',
  `  vercel env add WITNESS_AUTHORITY_KEY_PEM production --sensitive < ${authorityKeyPath}`,
  'Derive its public key from this file first; the Secret cannot be read back.',
  '',
  'Required operator action before live activation:',
  '1. Populate .env.production only on a secured operator machine when local preflight is required.',
  '2. Keep file permissions restricted to the operator account.',
  '3. Rotate any credential that is ever exposed outside the production secret store.',
  '',
  'This folder contains no live secret value until the operator places one here.'
].join('\n');

await fs.writeFile(vaultReadme, readme + '\n', { mode: 0o600 });

try {
  await fs.chmod(envFile, 0o600);
  await fs.chmod(vaultReadme, 0o600);
} catch {
  // Windows ACLs are managed by the operator/host OS; chmod is best-effort.
}

console.log(JSON.stringify({
  ok: true, envFile, envCreated, vaultDir, authorityKeyTarget: authorityKeyPath, populatedSecrets: false
}, null, 2));