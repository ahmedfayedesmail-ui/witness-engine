import { doctor as defaultDoctor } from './doctor.js';
import { resolveRepositoryUrl } from './license.js';
import { readAuthorization, validateAuthorization } from './authorization.js';
import { probeTarget as defaultProbeTarget } from './target-probe.js';

export const ONBOARDING_SCHEMA = 'witness-first-run-onboarding.v1';

function assertString(value, name, max = 512) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new Error(name + ' must be a non-empty bounded string.');
  }
  return value.trim();
}

function classifyTarget(url) {
  const parsed = new URL(assertString(url, 'url'));
  return {
    origin: parsed.origin,
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    isLocal:
      ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname) ||
      parsed.hostname.endsWith('.local') ||
      parsed.hostname.endsWith('.test') ||
      parsed.hostname.startsWith('192.168.') ||
      parsed.hostname.startsWith('10.')
  };
}

function checkEnvironment(env) {
  const checks = [
    ['node', env?.node?.ok === true],
    ['npm', env?.npm?.available === true],
    ['git', env?.git?.available === true],
    ['workspace', env?.workspaceWritable === true],
    ['browser', env?.selectedBrowserRuntime !== 'unavailable']
  ];
  return Object.fromEntries(checks.map(([name, ok]) => [name, ok]));
}

function buildAuthorizationStep({ target, local, grantPath = './witness-grant.json' }) {
  if (local) {
    return {
      command:
        'witness target authorize-local --url ' + target.origin +
        ' --repo . --output ' + grantPath,
      reason: 'Create an explicit local-repository authorization grant before deep scanning.'
    };
  }

  return {
    command:
      'witness target challenge --url ' + target.origin +
      ' --output ./witness-challenge.json',
    followUp:
      'After publishing the challenge, run witness target verify --url ' +
      target.origin +
      ' --challenge ./witness-challenge.json --output ' + grantPath,
    reason: 'URL reachability is not permission; public targets require explicit origin ownership verification.'
  };
}

export async function buildFirstRunOnboarding({
  url = null,
  repoPath = process.cwd(),
  local = false,
  grantPath = './witness-grant.json',
  grantFile = null,
  doctorFn = defaultDoctor,
  resolveRepoFn = resolveRepositoryUrl,
  probeFn = defaultProbeTarget
} = {}) {
  if (url !== null && typeof url !== 'string') {
    throw new Error('url must be a string when provided.');
  }

  const environment = await doctorFn({workspacePath: repoPath});
  const environmentChecks = checkEnvironment(environment);

  let authorizationGrant = null;
  let authorizationError = null;
  if (grantFile && url) {
    try {
      authorizationGrant = await readAuthorization(grantFile);
      validateAuthorization(authorizationGrant, {url, repo: authorizationGrant.authorizationType === 'local-repository' ? repoPath : null});
    } catch (error) {
      authorizationError = String(error?.message || error);
    }
  }

  let repository = null;
  let repositoryError = null;
  try {
    repository = await resolveRepoFn(repoPath);
  } catch (error) {
    repositoryError = String(error?.message || error);
  }

  let target = null;
  let probe = null;
  if (url) {
    target = classifyTarget(url);
    probe = await probeFn(url, {allowPrivate: local});
  }

  const environmentReady = Object.values(environmentChecks).every(Boolean);
  const repositoryReady = Boolean(repository);
  const targetReady = url ? probe?.ok === true : true;

  const authorization = url
    ? {
        required: true,
        provided: Boolean(authorizationGrant),
        valid: Boolean(authorizationGrant),
        method: local ? 'local-repository' : 'domain-verified',
        error: authorizationError,
        ...buildAuthorizationStep({target, local, grantPath})
      }
    : {
        required: true,
        provided: false,
        method: 'domain-verified-or-local',
        reason: 'Provide the application URL and an explicit WITNESS authorization grant before deep scanning.'
      };

  const steps = [];
  if (!environmentReady) {
    steps.push({
      id: 'environment',
      status: 'blocked',
      command: 'witness setup',
      reason: 'Runtime prerequisites are not ready.'
    });
  } else {
    steps.push({
      id: 'environment',
      status: 'ready',
      reason: 'Node, npm, git, workspace and a browser runtime are ready.'
    });
  }

  if (!repositoryReady) {
    steps.push({
      id: 'repository',
      status: 'blocked',
      command: 'cd /path/to/your/git/repository',
      reason: repositoryError || 'A Git repository is required for the most useful first scan.'
    });
  } else {
    steps.push({
      id: 'repository',
      status: 'ready',
      repository
    });
  }

  if (url) {
    steps.push({
      id: 'target',
      status: targetReady ? 'ready' : 'blocked',
      origin: target.origin,
      probe,
      reason: targetReady
        ? 'Target is reachable within the bounded probe.'
        : 'Target probe did not establish a usable scan target; fix reachability before authorization.'
    });
  } else {
    steps.push({
      id: 'target',
      status: 'required',
      reason: 'Supply --url for a target-specific onboarding assessment.'
    });
  }

  steps.push({
    id: 'authorization',
    status: 'required',
    ...authorization
  });

  const readyForAuthorization = environmentReady && repositoryReady && targetReady;
  const readyToScan = readyForAuthorization && authorization.valid === true;

  return Object.freeze({
    schema: ONBOARDING_SCHEMA,
    version: 1,
    readyToScan,
    target: target ? Object.freeze(target) : null,
    repository,
    environment: Object.freeze(environmentChecks),
    selectedBrowserRuntime: environment?.selectedBrowserRuntime || 'unavailable',
    authorization: Object.freeze(authorization),
    steps: Object.freeze(steps),
    readyForAuthorization,
    next: readyToScan
      ? Object.freeze({
          command:
            'witness scan --url ' + target.origin +
            ' --repo ' + repoPath +
            ' --grant ' + (grantFile || grantPath) +
            ' --mode full --personas auto --explore',
          note: 'All checked prerequisites and the supplied authorization grant are valid for this target.'
        })
      : Object.freeze({
          command: authorization.command || 'witness target challenge --url <target>',
          note: authorizationError
            ? 'The supplied authorization grant is invalid for this target. Re-issue a fresh origin-scoped grant.'
            : 'Resolve blocked prerequisites and obtain an explicit authorization grant before running a deep scan.'
        })
  });
}
