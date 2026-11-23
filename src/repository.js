import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const IGNORE_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', '.vercel', 'coverage', '.turbo', 'vendor']);
const TEXT_EXT = /\.(js|jsx|ts|tsx|mjs|cjs|json|html|css|scss|vue|svelte|md|sql|yaml|yml)$/i;
const MAX_FILE_BYTES = 512_000;

async function walk(root) {
  const files = [];
  async function visit(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (IGNORE_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await visit(full);
      else if (entry.isFile() && TEXT_EXT.test(entry.name)) files.push(full);
    }
  }
  await visit(root);
  return files;
}

function classifyFile(relative, content) {
  const tags = [];
  if (/(route|router|page|path)/i.test(relative) || /(?:router|routes|Route\s*\()/i.test(content)) tags.push('route');
  if (/(api|rpc|graphql|fetch\(|axios|supabase|request\()/i.test(content)) tags.push('network/backend');
  if (/(auth|login|signup|register|session|role|permission|rbac)/i.test(relative + '\n' + content)) tags.push('auth');
  if (/(checkout|payment|cart|order|refund|shipping)/i.test(relative + '\n' + content)) tags.push('commerce');
  if (/(admin|dashboard|seller|vendor|owner)/i.test(relative + '\n' + content)) tags.push('role-surface');
  if (/(i18n|localization|locale|rtl|translation)/i.test(relative + '\n' + content)) tags.push('localization');
  if (/(test|spec|playwright|cypress)/i.test(relative)) tags.push('tests');
  return [...new Set(tags)];
}

export function inferArchitectureEvidence(input = null) {
  const entries = Array.isArray(input)
    ? input.filter(item => item && item.manifest && typeof item.manifest === 'object')
    : (input && typeof input === 'object' && input.manifest
      ? [input]
      : (input && typeof input === 'object' ? [{path:'package.json', manifest:input}] : []));

  const manifests = entries.map(item => ({
    path: String(item.path || 'package.json'),
    manifest: item.manifest
  }));

  const packages = [];
  for (const {path: manifestPath, manifest} of manifests) {
    const deps = {
      ...(manifest?.dependencies && typeof manifest.dependencies === 'object' ? manifest.dependencies : {}),
      ...(manifest?.devDependencies && typeof manifest.devDependencies === 'object' ? manifest.devDependencies : {})
    };
    packages.push({path:manifestPath,manifest,deps});
  }

  const makeUnknown = () => ({status:'UNKNOWN', value:null, signals:[]});
  const findPackage = (names) => {
    for (const pkg of packages) {
      for (const name of names) {
        if (Object.prototype.hasOwnProperty.call(pkg.deps,name)) {
          return {
            path:pkg.path,
            name,
            manifest:pkg.manifest,
            signal:pkg.path + ' dependency ' + name
          };
        }
      }
    }
    return null;
  };
  const inferSingle = (candidates) => {
    for (const item of candidates) {
      const match = findPackage(item.names);
      if (match) return {
        status:'INFERRED',
        value:item.value,
        signals:[match.signal]
      };
    }
    return makeUnknown();
  };

  const frontendFramework = inferSingle([
    {value:'Angular',names:['@angular/core']},
    {value:'React',names:['react']},
    {value:'Vue',names:['vue']},
    {value:'Svelte',names:['svelte']},
    {value:'Next.js',names:['next']},
    {value:'Nuxt',names:['nuxt']}
  ]);

  const backendFramework = inferSingle([
    {value:'NestJS',names:['@nestjs/core']},
    {value:'Express',names:['express']},
    {value:'Fastify',names:['fastify']},
    {value:'Koa',names:['koa']}
  ]);

  const enginePkg = packages.find(pkg => pkg.manifest?.engines?.node);
  const runtime = enginePkg
    ? {status:'OBSERVED',value:'Node.js',signals:[enginePkg.path + ' engines.node=' + enginePkg.manifest.engines.node]}
    : (frontendFramework.value || backendFramework.value)
      ? {status:'INFERRED',value:'Node.js',signals:['JavaScript package manifest contains explicit framework/runtime dependencies']}
      : makeUnknown();

  const bundler = inferSingle([
    {value:'Vite',names:['vite']},
    {value:'Webpack',names:['webpack']},
    {value:'Angular CLI',names:['@angular/cli']}
  ]);

  const apiStyle = inferSingle([
    {value:'GraphQL',names:['graphql']},
    {value:'REST-like',names:['express','fastify','koa']}
  ]);

  const dataSignals = [];
  const addData=(value,signal)=>{if(!dataSignals.some(x=>x.value===value&&x.signal===signal)) dataSignals.push({value,signal});};
  for (const pkg of packages) {
    if (pkg.deps.pg || pkg.deps.postgres) addData('PostgreSQL',(pkg.deps.pg ? pkg.path + ' dependency pg' : pkg.path + ' dependency postgres'));
    if (pkg.deps.mysql2 || pkg.deps.mysql) addData('MySQL-compatible',(pkg.deps.mysql2 ? pkg.path + ' dependency mysql2' : pkg.path + ' dependency mysql'));
    if (pkg.deps.mongoose || pkg.deps.mongodb) addData('MongoDB',(pkg.deps.mongoose ? pkg.path + ' dependency mongoose' : pkg.path + ' dependency mongodb'));
    if (pkg.deps.ioredis || pkg.deps.redis) addData('Redis',(pkg.deps.ioredis ? pkg.path + ' dependency ioredis' : pkg.path + ' dependency redis'));
    if (pkg.deps['@supabase/supabase-js']) addData('Supabase',pkg.path + ' dependency @supabase/supabase-js');
    if (pkg.deps.sqlite3 || pkg.deps['better-sqlite3']) addData('SQLite',(pkg.deps.sqlite3 ? pkg.path + ' dependency sqlite3' : pkg.path + ' dependency better-sqlite3'));
  }

  const workspacePkg = packages.find(pkg => pkg.manifest?.workspaces);
  const nxPkg = findPackage(['nx']);
  const turboPkg = findPackage(['turbo']);
  const repoShape = nxPkg
    ? {status:'INFERRED',value:'Nx monorepo',signals:[nxPkg.signal]}
    : turboPkg
      ? {status:'INFERRED',value:'Turborepo workspace',signals:[turboPkg.signal]}
      : workspacePkg
        ? {status:'INFERRED',value:'npm/yarn/pnpm workspaces',signals:[workspacePkg.path + ' workspaces declaration']}
        : manifests.length > 1
          ? {status:'INFERRED',value:'multi-package repository',signals:[manifests.map(item=>item.path).join(', ')]}
          : manifests.length === 1
            ? {status:'INFERRED',value:'single-package repository',signals:[manifests[0].path + ' has no workspace declaration']}
            : makeUnknown();

  const manifestsSignal = manifests.map(item => item.path).sort();
  return {
    schema:'witness-architecture-evidence.v1',
    version:1,
    framework:frontendFramework,
    frontendArchitecture:{...frontendFramework},
    backendArchitecture:backendFramework,
    runtime,
    bundler,
    apiStyle,
    dataLayer:dataSignals.length
      ? {status:'INFERRED',value:[...new Set(dataSignals.map(x=>x.value))],signals:dataSignals.map(x=>x.signal)}
      : makeUnknown(),
    repositoryShape:repoShape,
    source:{
      manifestPath:manifests.length === 1 ? manifests[0].path : (manifests.find(item => item.path === 'package.json')?.path || null),
      manifests:manifestsSignal,
      available:manifests.length > 0
    }
  };
}

function discoverPatterns(content) {
  const rawRoutes = [...content.matchAll(/(?:href\s*=\s*[\"']|router\.(?:push|replace|navigate)\(\s*[\"']|(?:^|[\s,{])path\s*:\s*[\"']|(?:^|[\s,{])to\s*:\s*[\"'])([^\"']+)/gim)].map(m => m[1]);
  const routes = rawRoutes.filter(v => { const x=String(v||'').trim(); return x && !x.includes('${') && (x.startsWith('/') || /^https?:\/\//i.test(x)); });
  const api = [...content.matchAll(/(?:fetch\(\s*["'`]([^"'`]+)|axios\.(?:get|post|put|patch|delete)\(\s*["'`]([^"'`]+)|from\(\s*["'`]([^"'`]+))/gi)].map(m => m[1] || m[2] || m[3]);
  const roleWords = [...content.matchAll(/\b(admin|seller|vendor|owner|customer|staff|guest|unauthorized)\b/gi)].map(m => m[1].toLowerCase());
  const stateWords = [...content.matchAll(/\b(?:loading|pending|success|error|failed|empty|active|inactive|draft|published|approved|rejected|expired|cancelled|paid|unpaid|open|closed)\b/gi)].map(m => m[0].toLowerCase());
  const actions = [...content.matchAll(/(?:<button[^>]*>([^<]{1,120})|aria-label=[\"']([^\"']{1,120})[\"'])/gi)].map(m => (m[1] || m[2] || '').trim()).filter(Boolean);
  return { routes, api, roles: roleWords, states: stateWords, actions };
}

export async function inspectRepository(root, { maxFiles = 5000 } = {}) {
  const resolved = path.resolve(root);
  const stat = await fs.stat(resolved);
  if (!stat.isDirectory()) throw new Error(`Repository path is not a directory: ${resolved}`);
  const all = await walk(resolved);
  const selected = all.slice(0, maxFiles);
  const files = [];
  const routes = new Set();
  const api = new Set();
  const roles = new Set();
  const states = new Set();
  const actions = new Set();
  const riskFiles = [];
  const packageManifests = [];

  for (const file of selected) {
    const relative = path.relative(resolved, file).replaceAll(path.sep, '/');
    let content = '';
    try {
      const info = await fs.stat(file);
      if (info.size <= MAX_FILE_BYTES) content = await fs.readFile(file, 'utf8');
    } catch {}
    if (path.posix.basename(relative) === 'package.json' && content) {
      try {
        const parsed = JSON.parse(content);
        if (packageManifests.length < 64) packageManifests.push({path:relative,manifest:parsed});
      } catch {}
    }
    const patterns = discoverPatterns(content);
    patterns.routes.forEach(v => routes.add(v));
    patterns.api.forEach(v => api.add(v));
    patterns.roles.forEach(v => roles.add(v));
    patterns.states.forEach(v => states.add(v));
    patterns.actions.forEach(v => actions.add(v));
    const tags = classifyFile(relative, content);
    if (tags.some(t => ['auth', 'commerce', 'network/backend', 'role-surface'].includes(t))) riskFiles.push({ path: relative, tags });
    files.push({ path: relative, bytes: Buffer.byteLength(content), tags });
  }

  let git = { isRepo: false, branch: null, head: null };
  try {
    const { stdout: top } = await execFileAsync('git', ['rev-parse', '--show-toplevel'], { cwd: resolved });
    const { stdout: head } = await execFileAsync('git', ['rev-parse', '--short=12', 'HEAD'], { cwd: resolved });
    const { stdout: branch } = await execFileAsync('git', ['branch', '--show-current'], { cwd: resolved });
    git = { isRepo: true, root: top.trim(), branch: branch.trim() || null, head: head.trim() || null };
  } catch {}

  return {
    schema: 'witness-repository.v1',
    root: resolved,
    scannedFiles: files.length,
    totalCandidateFiles: all.length,
    truncated: all.length > selected.length,
    files,
    routes: [...routes].sort(),
    api: [...api].sort(),
    roles: [...roles].sort(),
    states: [...states].sort(),
    candidateActions: [...actions].sort(),
    riskFiles,
    architectureEvidence: inferArchitectureEvidence(packageManifests),
    packageManifests: packageManifests.map(item => ({path:item.path, name:item.manifest?.name || null, version:item.manifest?.version || null})),
    git
  };
}

export async function getGitRevisionHistory(repo, { maxRevisions = 50 } = {}) {
  const limit = Math.max(1, Math.min(500, Math.floor(maxRevisions)));
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['log', '-n', String(limit), '--format=%H%x1f%cI%x1f%s'],
      { cwd: path.resolve(repo), maxBuffer: 4 * 1024 * 1024 }
    );
    return stdout
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean)
      .map(line => {
        const [sha, timestamp, message] = line.split('\x1f');
        return {
          sha: sha || null,
          timestamp: timestamp || null,
          message: message || null
        };
      })
      .filter(item => item.sha);
  } catch {
    return [];
  }
}

// A base ref is passed to git as a revision. Refuse values git would read as an option
// (`--output=<path>` writes files) and say so, instead of returning an empty change set.
export function assertSafeGitRevision(value) {
  const ref = String(value ?? '');
  if (!ref || ref.length > 256 || ref.startsWith('-') || /[\u0000- \u007f]/.test(ref)) {
    throw new Error('Invalid change base revision: it must be a git revision, not an option or whitespace-containing value.');
  }
  return ref;
}

export async function getChangedFiles(repo, base = 'HEAD~1') {
  assertSafeGitRevision(base);
  try {
    const { stdout } = await execFileAsync('git', ['diff', '--name-only', `${base}...HEAD`], { cwd: path.resolve(repo) });
    return stdout.split('\n').map(v => v.trim()).filter(Boolean);
  } catch {
    return [];
  }
}
