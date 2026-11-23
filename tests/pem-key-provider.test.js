import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  createPemEd25519KeyProvider,
  MAX_AUTHORITY_KEY_FILE_BYTES
} from '../services/license-authority/pem-key-provider.js';

test('PEM authority key provider signs without crossing the raw-key boundary', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-authority-key-'));
  const keyPath = path.join(dir, 'authority.pem');
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  await fs.writeFile(keyPath, privateKey.export({type:'pkcs8', format:'pem'}), {mode:0o600});
  try {
    const provider = createPemEd25519KeyProvider({
      keyPath,
      kid: 'authority-2026-10',
      purpose: 'license-lease'
    });
    assert.equal(Object.prototype.hasOwnProperty.call(provider, 'privateKey'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(provider, 'secretKey'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(provider, 'keyObject'), false);

    const signer = await provider.getSigner({purpose:'license-lease'});
    assert.deepEqual(Object.keys(signer).sort(), ['kid', 'sign']);
    const bytes = Buffer.from('witness-authority-production-boundary');
    const signature = await signer.sign(bytes);
    assert.equal(
      crypto.verify(null, bytes, publicKey, Buffer.from(signature, 'base64url')),
      true
    );

    await assert.rejects(
      provider.getSigner({purpose:'other-purpose'}),
      (error) => error.code === 'AUTHORITY_KEY_PURPOSE_INVALID'
    );
  } finally {
    await fs.rm(dir, {recursive:true, force:true});
  }
});

test('PEM authority key provider rejects unsafe permissions, oversized files and non-Ed25519 keys', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'witness-authority-key-invalid-'));
  const keyPath = path.join(dir, 'authority.pem');
  const {privateKey:ed25519PrivateKey} = crypto.generateKeyPairSync('ed25519');
  await fs.writeFile(keyPath, ed25519PrivateKey.export({type:'pkcs8', format:'pem'}), {mode:0o640});
  try {
    const provider = createPemEd25519KeyProvider({keyPath, kid:'authority-test'});
    if (process.platform !== 'win32') {
      await assert.rejects(
        provider.getSigner({purpose:'license-lease'}),
        (error) => error.code === 'AUTHORITY_KEY_FILE_UNSAFE'
      );
    } else {
      const signer = await provider.getSigner({purpose:'license-lease'});
      assert.equal(typeof signer.sign, 'function');
    }

    await fs.chmod(keyPath, 0o600);
    await fs.writeFile(keyPath, 'x'.repeat(MAX_AUTHORITY_KEY_FILE_BYTES + 1), {mode:0o600});
    const oversizedProvider = createPemEd25519KeyProvider({keyPath, kid:'authority-test'});
    await assert.rejects(
      oversizedProvider.getSigner({purpose:'license-lease'}),
      (error) => error.code === 'AUTHORITY_KEY_FILE_TOO_LARGE'
    );

    const {privateKey:rsaPrivateKey} = crypto.generateKeyPairSync('rsa', {modulusLength:2048});
    await fs.writeFile(keyPath, rsaPrivateKey.export({type:'pkcs8', format:'pem'}), {mode:0o600});
    const rsaProvider = createPemEd25519KeyProvider({keyPath, kid:'authority-test'});
    await assert.rejects(
      rsaProvider.getSigner({purpose:'license-lease'}),
      (error) => error.code === 'AUTHORITY_SIGNING_KEY_INVALID'
    );
  } finally {
    await fs.rm(dir, {recursive:true, force:true});
  }
});

function ed25519Pem() {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  return {pem: privateKey.export({type:'pkcs8', format:'pem'}), publicKey};
}

test('PEM authority key provider signs with a key from a secret environment variable, its line breaks real or escaped', async () => {
  const {pem, publicKey} = ed25519Pem();
  const bytes = Buffer.from('witness-authority-environment-key');
  for (const keyPem of [pem, pem.trimEnd().replace(/\n/g, '\\n'), pem.replace(/\n/g, '\r\n')]) {
    const provider = createPemEd25519KeyProvider({keyPem, kid:'rehearsal-env-1'});
    assert.equal(Object.prototype.hasOwnProperty.call(provider, 'keyPem'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(provider, 'keyObject'), false);

    const signer = await provider.getSigner({purpose:'license-lease'});
    assert.deepEqual(Object.keys(signer).sort(), ['kid', 'sign']);
    assert.equal(signer.kid, 'rehearsal-env-1');
    const signature = await signer.sign(bytes);
    assert.equal(crypto.verify(null, bytes, publicKey, Buffer.from(signature, 'base64url')), true);
  }
});

test('PEM authority key provider refuses a bad key from the environment when it is created, and the refusal carries no key text', () => {
  const {publicKey} = ed25519Pem();
  const rsaPem = crypto.generateKeyPairSync('rsa', {modulusLength:2048}).privateKey.export({type:'pkcs8', format:'pem'});
  const cases = [
    publicKey.export({type:'spki', format:'pem'}),
    rsaPem,
    '-----BEGIN PRIVATE KEY-----\\nbm90LWEta2V5\\n-----END PRIVATE KEY-----',
    'x'.repeat(MAX_AUTHORITY_KEY_FILE_BYTES + 1)
  ];
  for (const keyPem of cases) {
    assert.throws(
      () => createPemEd25519KeyProvider({keyPem, kid:'authority-test'}),
      (error) => {
        assert.equal(error.code, 'AUTHORITY_SIGNING_KEY_INVALID');
        assert.deepEqual(error.details, {});
        assert.equal(error.message.includes('KEY-----'), false);
        return true;
      }
    );
  }
});

test('PEM authority key provider takes exactly one key source', () => {
  const {pem} = ed25519Pem();
  assert.throws(
    () => createPemEd25519KeyProvider({keyPem:pem, keyPath:'/run/secrets/authority.pem', kid:'authority-test'}),
    (error) => error.code === 'AUTHORITY_KEY_SOURCE_AMBIGUOUS'
  );
  for (const source of [{}, {keyPem:''}, {keyPem:'   '}, {keyPath:''}]) {
    assert.throws(
      () => createPemEd25519KeyProvider({...source, kid:'authority-test'}),
      (error) => error.code === 'AUTHORITY_KEY_PROVIDER_INVALID'
    );
  }
});
