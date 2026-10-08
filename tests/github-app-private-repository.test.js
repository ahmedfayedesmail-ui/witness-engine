import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  PRIVATE_CHECKOUT_STATE_TTL_MS,
  buildGitHubAppInstallUrl,
  buildGitHubAppUserAuthorizationUrl,
  buildGitHubAppUserAuthorizationUrlForState,
  createGitHubAppPkcePair,
  createGitHubAppJwt,
  inspectPrivateCheckoutState,
  issuePrivateCheckoutState,
  consumePrivateCheckoutState,
  loadGitHubAppConfig,
  verifyPrivateCheckoutInstallationHint,
  verifyPrivateRepositoryChallenge
} from '../services/billing/github-app-private-repository.js';
import { issueCheckoutRepositoryChallenge } from '../services/billing/checkout-challenge.js';

const challengeSecret = 'challenge-secret-012345678901234567890123';
const stateSecret = 'state-secret-012345678901234567890123456789';
const repoUrl = 'https://github.com/acme/private-repo';
const now = new Date('2026-10-07T10:00:00.000Z');

const keyPair = crypto.generateKeyPairSync('rsa', {modulusLength: 2048});
const privateKey = keyPair.privateKey.export({type: 'pkcs8', format: 'pem'});
const publicKey = keyPair.publicKey;

function response(status, body) {
  return {
    status,
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    }
  };
}

function makeChallengeAndState() {
  const challenge = issueCheckoutRepositoryChallenge({
    repoUrl,
    secret: challengeSecret,
    now
  });
  const state = issuePrivateCheckoutState({
    repoUrl,
    customerId: 'cust_opaque_123',
    activationId: 'activation_123',
    secret: stateSecret,
    now
  });
  return {challenge, state};
}

function makeConfig() {
  return {
    appId: 777,
    clientId: 'Iv1.test-client',
    clientSecret: 'test-client-secret',
    appSlug: 'witness-engine',
    callbackUrl: 'https://witness-engine.com/api/checkout/private/callback',
    privateKey,
    stateSecret
  };
}

function installResponse() {
  return {
    id: 9001,
    app_id: 777,
    account: {id: 501, login: 'acme'},
    repository_selection: 'selected',
    suspended_at: null,
    suspended_by: null
  };
}

function callsForSuccessfulVerification(challenge) {
  const encodedFile = Buffer.from(challenge.fileContent, 'utf8').toString('base64');
  return [
    ['repository-installation', response(200, {
      id: 9001,
      app_id: 777,
      account: {id: 501, login: 'acme'}
    })],
    ['installation', response(200, installResponse())],
    ['oauth', response(200, {access_token: 'ghu_TRANSIENT_USER_TOKEN'})],
    ['user', response(200, {id: 42, login: 'alice'})],
    ['user-installations', response(200, {
      installations: [{id: 9001, app_id: 777, account: {id: 501, login: 'acme'}}]
    })],
    ['repo', response(200, {
      id: 4001,
      full_name: 'acme/private-repo',
      private: true
    })],
    ['access-token', response(201, {token: 'ghs_TRANSIENT_INSTALLATION_TOKEN'})],
    ['contents', response(200, {
      type: 'file',
      encoding: 'base64',
      content: encodedFile
    })]
  ];
}

function queueFetch(responses) {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url, init = {}) => {
      const next = responses.shift();
      if (!next) throw new Error('unexpected fetch: ' + url);
      calls.push({url, init, tag: next[0]});
      return next[1];
    }
  };
}

test('GitHub App JWT is RS256, short-lived, and contains no secret key material', () => {
  const token = createGitHubAppJwt({appId: 777, privateKey, now});
  const [header, payload, signature] = token.split('.');
  assert.equal(JSON.parse(Buffer.from(header, 'base64url').toString('utf8')).alg, 'RS256');
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  assert.equal(claims.iss, '777');
  assert.equal(claims.exp - claims.iat, 540);
  assert.equal(
    crypto.verify(
      'RSA-SHA256',
      Buffer.from(header + '.' + payload),
      publicKey,
      Buffer.from(signature, 'base64url')
    ),
    true
  );
  assert.equal(token.includes(privateKey), false);
});

test('private checkout state binds opaque customer, activation and repository and expires', () => {
  const issued = issuePrivateCheckoutState({
    repoUrl,
    customerId: 'cust_opaque_123',
    activationId: 'activation_123',
    secret: stateSecret,
    now
  });
  const inspected = inspectPrivateCheckoutState(issued.state, {
    secret: stateSecret,
    now: new Date(now.getTime() + PRIVATE_CHECKOUT_STATE_TTL_MS - 1000)
  });
  assert.equal(inspected.repoUrl, repoUrl);
  assert.equal(inspected.customerId, 'cust_opaque_123');
  assert.equal(inspected.activationId, 'activation_123');
  assert.match(inspected.nonce, /^[a-f0-9]{32}$/);

  assert.throws(
    () => inspectPrivateCheckoutState(issued.state, {
      secret: stateSecret,
      now: new Date(now.getTime() + PRIVATE_CHECKOUT_STATE_TTL_MS + 1)
    }),
    (error) => error.code === 'GITHUB_APP_STATE_EXPIRED'
  );
});

test('private checkout installation URL carries only the signed state', () => {
  const url = buildGitHubAppInstallUrl({
    appSlug: 'witness-engine',
    state: 'signed.state-token'
  });
  assert.equal(
    url,
    'https://github.com/apps/witness-engine/installations/new?state=signed.state-token'
  );
});

test('GitHub App OAuth authorization uses exact callback, signed state and S256 PKCE', () => {
  const pkce = createGitHubAppPkcePair();
  assert.match(pkce.codeVerifier, /^[A-Za-z0-9_-]{43}$/);
  assert.match(pkce.codeChallenge, /^[A-Za-z0-9_-]{43}$/);
  const expectedChallenge = crypto.createHash('sha256').update(pkce.codeVerifier, 'ascii').digest('base64url');
  assert.equal(pkce.codeChallenge, expectedChallenge);

  const url = new URL(buildGitHubAppUserAuthorizationUrl({
    clientId: 'Iv1.test-client',
    callbackUrl: 'https://witness-engine.com/api/checkout/private/callback',
    state: 'signed.state-token',
    codeChallenge: pkce.codeChallenge
  }));

  assert.equal(url.origin, 'https://github.com');
  assert.equal(url.pathname, '/login/oauth/authorize');
  assert.equal(url.searchParams.get('client_id'), 'Iv1.test-client');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://witness-engine.com/api/checkout/private/callback');
  assert.equal(url.searchParams.get('state'), 'signed.state-token');
  assert.equal(url.searchParams.get('code_challenge'), pkce.codeChallenge);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
});

test('private checkout state deterministically binds PKCE to the same signed transaction', () => {
  const first = makeChallengeAndState();
  const second = makeChallengeAndState();

  const firstAuth = buildGitHubAppUserAuthorizationUrlForState({
    clientId: 'Iv1.test-client',
    callbackUrl: 'https://witness-engine.com/api/checkout/private/callback',
    state: first.state.state,
    stateSecret,
    now
  });
  const secondAuth = buildGitHubAppUserAuthorizationUrlForState({
    clientId: 'Iv1.test-client',
    callbackUrl: 'https://witness-engine.com/api/checkout/private/callback',
    state: second.state.state,
    stateSecret,
    now
  });

  const firstUrl = new URL(firstAuth.url);
  const secondUrl = new URL(secondAuth.url);
  assert.equal(firstUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.match(firstUrl.searchParams.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
  assert.match(secondUrl.searchParams.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(
    firstUrl.searchParams.get('code_challenge'),
    secondUrl.searchParams.get('code_challenge')
  );

  const firstAgain = buildGitHubAppUserAuthorizationUrlForState({
    clientId: 'Iv1.test-client',
    callbackUrl: 'https://witness-engine.com/api/checkout/private/callback',
    state: first.state.state,
    stateSecret,
    now
  });
  assert.equal(
    new URL(firstAgain.url).searchParams.get('code_challenge'),
    firstUrl.searchParams.get('code_challenge')
  );
});

test('Setup installation hints are validated against the exact repository and configured App before binding', async () => {
  const {state} = makeChallengeAndState();
  const mock = queueFetch([
    ['repository-installation', response(200, {
      id: 9001,
      app_id: 777,
      account: {id: 501, login: 'acme'}
    })],
    ['installation', response(200, installResponse())]
  ]);

  await assert.rejects(
    verifyPrivateCheckoutInstallationHint({
      stateToken: state.state,
      stateSecret,
      installationId: 9999,
      config: makeConfig(),
      fetchImpl: mock.fetchImpl,
      now
    }),
    error => error.code === 'GITHUB_APP_INSTALLATION_MISMATCH'
  );
  assert.equal(mock.calls.length, 1);

  const valid = await verifyPrivateCheckoutInstallationHint({
    stateToken: state.state,
    stateSecret,
    installationId: 9001,
    config: makeConfig(),
    fetchImpl: queueFetch([
      ['repository-installation', response(200, {
        id: 9001,
        app_id: 777,
        account: {id: 501, login: 'acme'}
      })],
      ['installation', response(200, installResponse())]
    ]).fetchImpl,
    now
  });
  assert.equal(valid.id, 9001);
  assert.equal(valid.accountLogin, 'acme');
});

test('successful private repository proof uses OAuth user authorization and repository-scoped installation token', async () => {
  const {challenge, state} = makeChallengeAndState();
  const queue = callsForSuccessfulVerification(challenge);
  const mock = queueFetch(queue);

  const proof = await verifyPrivateRepositoryChallenge({
    token: challenge.token,
    challengeSecret,
    stateToken: state.state,
    stateSecret,
    installationId: 9001,
    oauthCode: 'oauth-code',
    consume: async () => true,
    config: makeConfig(),
    fetchImpl: mock.fetchImpl,
    now
  });

  assert.equal(proof.schema, 'witness-repository-binding.v1');
  assert.equal(proof.status, 'verified');
  assert.equal(proof.method, 'github-app-installation-content');
  assert.equal(proof.repoUrl, repoUrl);
  assert.equal(proof.userId, 42);
  assert.equal(proof.customerId, 'cust_opaque_123');
  assert.equal(proof.activationId, 'activation_123');
  assert.equal(proof.installationId, 9001);
  assert.equal(proof.repositoryId, 4001);

  const tokenHeaders = mock.calls
    .filter((call) => call.init?.headers?.Authorization)
    .map((call) => call.init.headers.Authorization);
  assert.equal(tokenHeaders.some((value) => value === 'Bearer ghu_TRANSIENT_USER_TOKEN'), true);
  assert.equal(tokenHeaders.some((value) => value === 'Bearer ghs_TRANSIENT_INSTALLATION_TOKEN'), true);

  const tokenCreation = mock.calls.find((call) => call.tag === 'access-token');
  assert.match(tokenCreation.init.body, /"repository_ids":\[4001\]/);
  assert.match(tokenCreation.init.body, /"contents":"read"/);
  assert.match(tokenCreation.init.body, /"metadata":"read"/);

  const serializedProof = JSON.stringify(proof);
  assert.equal(serializedProof.includes('ghu_TRANSIENT_USER_TOKEN'), false);
  assert.equal(serializedProof.includes('ghs_TRANSIENT_INSTALLATION_TOKEN'), false);
});

test('private repository proof consumes checkout state exactly once', async () => {
  const {challenge, state} = makeChallengeAndState();
  const queue = callsForSuccessfulVerification(challenge);
  const mock = queueFetch(queue);
  let consumed = false;
  const consume = async () => {
    if (consumed) return false;
    consumed = true;
    return true;
  };

  const first = await verifyPrivateRepositoryChallenge({
    token: challenge.token,
    challengeSecret,
    stateToken: state.state,
    stateSecret,
    installationId: 9001,
    oauthCode: 'oauth-code',
    config: makeConfig(),
    consume,
    fetchImpl: mock.fetchImpl,
    now
  });

  assert.equal(first.activationId, 'activation_123');
  assert.equal(consumed, true);

  await assert.rejects(
    verifyPrivateRepositoryChallenge({
      token: challenge.token,
      challengeSecret,
      stateToken: state.state,
      stateSecret,
      installationId: 9001,
      oauthCode: 'oauth-code',
      config: makeConfig(),
      consume,
      fetchImpl: async () => {
        throw new Error('provider must not be called after state consumption');
      },
      now
    }),
    error => error.code === 'GITHUB_APP_STATE_REPLAYED'
  );
});

test('wrong installation id is rejected before OAuth exchange', async () => {
  const {challenge, state} = makeChallengeAndState();
  const queue = callsForSuccessfulVerification(challenge);
  const mock = queueFetch(queue);

  await assert.rejects(
    verifyPrivateRepositoryChallenge({
      token: challenge.token,
      challengeSecret,
      stateToken: state.state,
      stateSecret,
      installationId: 9999,
      oauthCode: 'oauth-code',
      consume: async () => true,
      config: makeConfig(),
      fetchImpl: mock.fetchImpl,
      now
    }),
    (error) => error.code === 'GITHUB_APP_INSTALLATION_MISMATCH'
  );
  assert.equal(mock.calls.length, 1);
});

test('wrong GitHub App identity is rejected', async () => {
  const {challenge, state} = makeChallengeAndState();
  const queue = callsForSuccessfulVerification(challenge);
  queue[0] = ['repository-installation', response(200, {
    id: 9001,
    app_id: 888,
    account: {id: 501, login: 'acme'}
  })];
  const mock = queueFetch(queue);

  await assert.rejects(
    verifyPrivateRepositoryChallenge({
      token: challenge.token,
      challengeSecret,
      stateToken: state.state,
      stateSecret,
      installationId: 9001,
      oauthCode: 'oauth-code',
      consume: async () => true,
      config: makeConfig(),
      fetchImpl: mock.fetchImpl,
      now
    }),
    (error) => error.code === 'GITHUB_APP_APPLICATION_MISMATCH'
  );
});

test('uninstalled or revoked installation fails closed', async () => {
  const {challenge, state} = makeChallengeAndState();
  const queue = callsForSuccessfulVerification(challenge);
  queue[1] = ['installation', response(404, {message: 'Not Found'})];
  const mock = queueFetch(queue);

  await assert.rejects(
    verifyPrivateRepositoryChallenge({
      token: challenge.token,
      challengeSecret,
      stateToken: state.state,
      stateSecret,
      installationId: 9001,
      oauthCode: 'oauth-code',
      consume: async () => true,
      config: makeConfig(),
      fetchImpl: mock.fetchImpl,
      now
    }),
    (error) => error.code === 'GITHUB_APP_PROVIDER_REJECTED'
  );
});

test('organization approval boundary is enforced by the user installation list', async () => {
  const {challenge, state} = makeChallengeAndState();
  const queue = callsForSuccessfulVerification(challenge);
  queue[4] = ['user-installations', response(200, {
    installations: []
  })];
  const mock = queueFetch(queue);

  await assert.rejects(
    verifyPrivateRepositoryChallenge({
      token: challenge.token,
      challengeSecret,
      stateToken: state.state,
      stateSecret,
      installationId: 9001,
      oauthCode: 'oauth-code',
      consume: async () => true,
      config: makeConfig(),
      fetchImpl: mock.fetchImpl,
      now
    }),
    (error) => error.code === 'GITHUB_APP_USER_INSTALLATION_MISMATCH'
  );
});

test('expired or invalid user access token fails closed without exposing the token', async () => {
  const {challenge, state} = makeChallengeAndState();
  const queue = callsForSuccessfulVerification(challenge);
  queue[3] = ['user', response(401, {message: 'Bad credentials'})];
  const mock = queueFetch(queue);

  await assert.rejects(
    verifyPrivateRepositoryChallenge({
      token: challenge.token,
      challengeSecret,
      stateToken: state.state,
      stateSecret,
      installationId: 9001,
      oauthCode: 'oauth-code',
      consume: async () => true,
      config: makeConfig(),
      fetchImpl: mock.fetchImpl,
      now
    }),
    (error) => error.code === 'GITHUB_APP_PROVIDER_REJECTED' && !String(error.message).includes('ghu_')
  );
});

test('insufficient repository permission fails before installation token creation', async () => {
  const {challenge, state} = makeChallengeAndState();
  const queue = callsForSuccessfulVerification(challenge);
  queue[5] = ['repo', response(403, {message: 'Resource not accessible by integration'})];
  const mock = queueFetch(queue);

  await assert.rejects(
    verifyPrivateRepositoryChallenge({
      token: challenge.token,
      challengeSecret,
      stateToken: state.state,
      stateSecret,
      installationId: 9001,
      oauthCode: 'oauth-code',
      consume: async () => true,
      config: makeConfig(),
      fetchImpl: mock.fetchImpl,
      now
    }),
    (error) => error.code === 'GITHUB_APP_PROVIDER_REJECTED'
  );
});

test('repository mismatch and public repository are rejected', async () => {
  const {challenge, state} = makeChallengeAndState();
  const mismatchQueue = callsForSuccessfulVerification(challenge);
  mismatchQueue[5] = ['repo', response(200, {
    id: 4001,
    full_name: 'acme/different-repo',
    private: true
  })];
  const mismatch = queueFetch(mismatchQueue);

  await assert.rejects(
    verifyPrivateRepositoryChallenge({
      token: challenge.token,
      challengeSecret,
      stateToken: state.state,
      stateSecret,
      installationId: 9001,
      oauthCode: 'oauth-code',
      consume: async () => true,
      config: makeConfig(),
      fetchImpl: mismatch.fetchImpl,
      now
    }),
    (error) => error.code === 'GITHUB_APP_REPOSITORY_MISMATCH'
  );

  const publicQueue = callsForSuccessfulVerification(challenge);
  publicQueue[5] = ['repo', response(200, {
    id: 4001,
    full_name: 'acme/private-repo',
    private: false
  })];
  const publicMock = queueFetch(publicQueue);

  await assert.rejects(
    verifyPrivateRepositoryChallenge({
      token: challenge.token,
      challengeSecret,
      stateToken: state.state,
      stateSecret,
      installationId: 9001,
      oauthCode: 'oauth-code',
      consume: async () => true,
      config: makeConfig(),
      fetchImpl: publicMock.fetchImpl,
      now
    }),
    (error) => error.code === 'GITHUB_APP_REPOSITORY_NOT_PRIVATE'
  );
});

test('state and repository challenge substitution is rejected', async () => {
  const {challenge} = makeChallengeAndState();
  const otherState = issuePrivateCheckoutState({
    repoUrl: 'https://github.com/acme/other-repo',
    customerId: 'cust_opaque_123',
    activationId: 'activation_123',
    secret: stateSecret,
    now
  });

  await assert.rejects(
    verifyPrivateRepositoryChallenge({
      token: challenge.token,
      challengeSecret,
      stateToken: otherState.state,
      stateSecret,
      installationId: 9001,
      oauthCode: 'oauth-code',
      consume: async () => true,
      config: makeConfig(),
      fetchImpl: async () => response(500, {}),
      now
    }),
    (error) => error.code === 'GITHUB_APP_STATE_REPOSITORY_MISMATCH'
  );

  const tampered = challenge.token.slice(0, -1) + (challenge.token.endsWith('a') ? 'b' : 'a');
  await assert.rejects(
    verifyPrivateRepositoryChallenge({
      token: tampered,
      challengeSecret,
      stateToken: makeChallengeAndState().state.state,
      stateSecret,
      installationId: 9001,
      oauthCode: 'oauth-code',
      consume: async () => true,
      config: makeConfig(),
      fetchImpl: async () => response(500, {}),
      now
    }),
    (error) => error.code === 'CHECKOUT_CHALLENGE_TOKEN_INVALID'
  );
});

test('redirect and network failures fail closed without token leakage', async () => {
  const {challenge, state} = makeChallengeAndState();
  const queue = callsForSuccessfulVerification(challenge);
  queue[0] = ['repository-installation', response(302, '')];
  const redirectMock = queueFetch(queue);

  await assert.rejects(
    verifyPrivateRepositoryChallenge({
      token: challenge.token,
      challengeSecret,
      stateToken: state.state,
      stateSecret,
      installationId: 9001,
      oauthCode: 'oauth-code',
      consume: async () => true,
      config: makeConfig(),
      fetchImpl: redirectMock.fetchImpl,
      now
    }),
    (error) => error.code === 'GITHUB_APP_PROVIDER_REDIRECT'
  );

  const {challenge: networkChallenge, state: networkState} = makeChallengeAndState();
  await assert.rejects(
    verifyPrivateRepositoryChallenge({
      token: networkChallenge.token,
      challengeSecret,
      stateToken: networkState.state,
      stateSecret,
      installationId: 9001,
      oauthCode: 'oauth-code',
      consume: async () => true,
      config: makeConfig(),
      fetchImpl: async () => {
        throw new Error('simulated network failure');
      },
      now
    }),
    (error) => error.code === 'GITHUB_APP_PROVIDER_ERROR' && !String(error.message).includes('oauth-code')
  );
});

test('nonce/content mismatch fails closed', async () => {
  const {challenge, state} = makeChallengeAndState();
  const queue = callsForSuccessfulVerification(challenge);
  queue[7] = ['contents', response(200, {
    type: 'file',
    encoding: 'base64',
    content: Buffer.from(challenge.fileContent.replace('repository: https://github.com/acme/private-repo', 'repository: https://github.com/acme/other-repo'), 'utf8').toString('base64')
  })];
  const mock = queueFetch(queue);

  await assert.rejects(
    verifyPrivateRepositoryChallenge({
      token: challenge.token,
      challengeSecret,
      stateToken: state.state,
      stateSecret,
      installationId: 9001,
      oauthCode: 'oauth-code',
      consume: async () => true,
      config: makeConfig(),
      fetchImpl: mock.fetchImpl,
      now
    }),
    (error) => error.code === 'GITHUB_APP_CONTENT_MISMATCH'
  );
});

test('private checkout state requires durable single-use replay consumption', async () => {
  const issued = issuePrivateCheckoutState({
    repoUrl,
    customerId: 'cust_opaque_123',
    activationId: 'activation_123',
    secret: stateSecret,
    now
  });

  let claimed = false;
  const consume = async () => {
    if (claimed) return false;
    claimed = true;
    return true;
  };

  const first = await consumePrivateCheckoutState(issued.state, {
    secret: stateSecret,
    consume,
    now
  });
  assert.equal(first.activationId, 'activation_123');

  await assert.rejects(
    consumePrivateCheckoutState(issued.state, {
      secret: stateSecret,
      consume,
      now
    }),
    (error) => error.code === 'GITHUB_APP_STATE_REPLAYED'
  );
});

test('config loader fails closed when App secrets are missing or callback is unsafe', async () => {
  await assert.rejects(
    loadGitHubAppConfig({
      env: {
        WITNESS_GITHUB_APP_ID: '777',
        WITNESS_GITHUB_APP_CLIENT_ID: 'client',
        WITNESS_GITHUB_APP_CLIENT_SECRET: 'secret',
        WITNESS_GITHUB_APP_SLUG: 'witness-engine',
        WITNESS_GITHUB_APP_CALLBACK_URL: 'https://witness-engine.com/callback',
        WITNESS_PRIVATE_CHECKOUT_STATE_SECRET: stateSecret
      }
    }),
    (error) => error.code === 'GITHUB_APP_PRIVATE_KEY_UNAVAILABLE'
  );

  await assert.rejects(
    loadGitHubAppConfig({
      env: {
        WITNESS_GITHUB_APP_ID: '777',
        WITNESS_GITHUB_APP_CLIENT_ID: 'client',
        WITNESS_GITHUB_APP_CLIENT_SECRET: 'secret',
        WITNESS_GITHUB_APP_SLUG: 'witness-engine',
        WITNESS_GITHUB_APP_CALLBACK_URL: 'http://witness-engine.com/callback',
        WITNESS_PRIVATE_CHECKOUT_STATE_SECRET: stateSecret,
        WITNESS_GITHUB_APP_PRIVATE_KEY: privateKey
      }
    }),
    (error) => error.code === 'GITHUB_APP_CALLBACK_INVALID'
  );

  const loaded = await loadGitHubAppConfig({
    env: {
      WITNESS_GITHUB_APP_ID: '777',
      WITNESS_GITHUB_APP_CLIENT_ID: 'client',
      WITNESS_GITHUB_APP_CLIENT_SECRET: 'secret',
      WITNESS_GITHUB_APP_SLUG: 'witness-engine',
      WITNESS_GITHUB_APP_CALLBACK_URL: 'https://witness-engine.com/callback',
      WITNESS_PRIVATE_CHECKOUT_STATE_SECRET: stateSecret,
      WITNESS_GITHUB_APP_PRIVATE_KEY: privateKey
    }
  });
  assert.equal(loaded.appId, 777);
  assert.equal(loaded.clientId, 'client');
});
