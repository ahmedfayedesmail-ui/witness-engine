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

test('PEM authority key provider can sign from serverless environment PEM without exposing raw key through the signer', async () => {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
  const keyPem = privateKey.export({type:'pkcs8', format:'pem'});
  const provider = createPemEd25519KeyProvider({
    keyPem,
    kid: 'authority-serverless-2026-10',
    purpose: 'license-lease'
  });

  assert.equal(Object.prototype.hasOwnProperty.call(provider, 'privateKey'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(provider, 'keyPem'), false);

  const signer = await provider.getSigner({purpose:'license-lease'});
  const bytes = Buffer.from('witness-serverless-authority-boundary');
  const signature = await signer.sign(bytes);
  assert.equal(
    crypto.verify(null, bytes, publicKey, Buffer.from(signature, 'base64url')),
    true
  );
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
