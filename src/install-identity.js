import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

// A per-installation Ed25519 key that signs local-repository (operator-attested) grants.
// It proves only that a grant was issued by this installation. It does not prove that the
// operator owns a website or any third-party system.

export const INSTALL_KEY_FILE = 'install-grant-key.pem';

export function witnessHome(env = process.env) {
  return path.resolve(env.WITNESS_HOME || path.join(os.homedir(), '.witness'));
}

function kidFor(publicKey) {
  return 'install-' + crypto.createHash('sha256').update(publicKey.export({type: 'spki', format: 'der'})).digest('hex').slice(0, 16);
}

function readKey(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile()) throw new Error('Install grant key must be a regular file: ' + file);
  if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
    throw new Error('Install grant key must not be readable or writable by group or other users: ' + file);
  }
  const privateKey = crypto.createPrivateKey(fs.readFileSync(file, 'utf8'));
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('Install grant key must be Ed25519: ' + file);
  return privateKey;
}

// Returns {kid, publicKeyPem, sign(bytes)}; the private key never leaves this closure.
// With create=false a missing key returns null instead of being generated.
export function loadInstallIdentity({env = process.env, create = false} = {}) {
  const dir = witnessHome(env);
  const file = path.join(dir, INSTALL_KEY_FILE);
  let privateKey;
  if (fs.existsSync(file)) {
    privateKey = readKey(file);
  } else {
    if (!create) return null;
    fs.mkdirSync(dir, {recursive: true, mode: 0o700});
    const pair = crypto.generateKeyPairSync('ed25519');
    try {
      fs.writeFileSync(file, pair.privateKey.export({type: 'pkcs8', format: 'pem'}), {mode: 0o600, flag: 'wx'});
      privateKey = pair.privateKey;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      privateKey = readKey(file);
    }
  }
  const publicKey = crypto.createPublicKey(privateKey);
  return Object.freeze({
    kid: kidFor(publicKey),
    publicKeyPem: publicKey.export({type: 'spki', format: 'pem'}),
    sign: (bytes) => crypto.sign(null, bytes, privateKey).toString('base64url')
  });
}
