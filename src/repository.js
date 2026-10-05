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

export function inferArchitectureEvidence(manifest = null) {
  const dependencies = {
    ...(manifest?.dependencies && typeof manifest.dependencies === 'object' ? manifest.dependencies : {}),
    ...(manifest?.devDependencies && typeof manifest.devDependencies === 'object' ? manifest.devDependencies : {})
  };
  const has = (name) => Object.prototype.hasOwnProperty.call(dependencies, name);

  const makeUnknown = () => ({status:'UNKNOWN', value:null, signals:[]});
  const pick = (candidates) => {
    for (const item of candidates) {
      if (item.match()) {
        return {
          status:'INFERRED',
          value:item.value,
          signals:[item.signal]
        };
      }
    }
    return makeUnknown();
  };

  const frontendFramework = pick([
    {value:'Angular', signal:'package.json dependency @angular/core', match:()=>has('@angular/core')},
    {value:'React', signal:'package.json dependency react', match:()=>has('react')},
    {value:'Vue', signal:'package.json dependency vue', match:()=>has('vue')},
    {value:'Svelte', signal:'package.json dependency svelte', match:()=>has('svelte')},
    {value:'Next.js', signal:'package.json dependency next', match:()=>has('next')},
    {value:'Nuxt', signal:'package.json dependency nuxt', match:()=>has('nuxt')}
  ]);

  const backendFramework = pick([
    {value:'NestJS', signal:'package.json dependency @nestjs/core', match:()=>has('@nestjs/core')},
    {value:'Express', signal:'package.json dependency express', match:()=>has('express')},
    {value:'Fastify', signal:'package.json dependency fastify', match:()=>has('fastify')},
    {value:'Koa', signal:'package.json dependency koa', match:()=>has('koa')}
  ]);

  const runtime = manifest?.engines?.node
    ? {status:'OBSERVED', value:'Node.js', signals:[`package.json engines.node=${manifest.engines.node}`]}
    : (frontendFramework.value || backendFramework.value)
      ? {status:'INFERRED', value:'Node.js', signals:['JavaScript package manifest contains server/runtime framework dependencies']}
      : makeUnknown();

  const bundler = pick([
    {value:'Vite', signal:'package.json dependency vite', match:()=>has('vite')},
    {value:'Webpack', signal:'package.json dependency webpack', match:()=>has('webpack')},
    {value:'Angular CLI', signal:'package.json dependency @angular/cli', match:()=>has('@angular/cli')}
  ]);

  const apiStyle = pick([
    {value:'GraphQL', signal:'package.json dependency graphql', match:()=>has('graphql')},
    {value:'REST-like', signal:'package.json dependency express/fastify/koa', match:()=>has('express') || has('fastify') || has('koa')}
  ]);

  const dataSignals = [];
  const addData=(value,signal)=>{if(!dataSignals.some(x=>x.value===value)) dataSignals.push({value,signal});};
  if(has('pg') || has('postgres')) addData('PostgreSQL', has('pg') ? 'package.json dependency pg' : 'package.json dependency postgres');
  if(has('mysql2') || has('mysql')) addData('MySQL-compatible', has('mysql2') ? 'package.json dependency mysql2' : 'package.json dependency mysql');
  if(has('mongoose') || has('mongodb')) addData('MongoDB', has('mongoose') ? 'package.json dependency mongoose' : 'package.json dependency mongodb');
  if(has('ioredis') || has('redis')) addData('Redis', has('ioredis') ? 'package.json dependency ioredis' : 'package.json dependency redis');
  if(has('@supabase/supabase-js')) addData('Supabase', 'package.json dependency @supabase/supabase-js');

  const workspace = manifest?.workspaces;
  const repoShape = has('nx')
    ? {status:'INFERRED',value:'Nx monorepo',signals:['package.json dependency nx']}
    : has('turbo')
      ? {status:'INFERRED',value:'Turborepo workspace',signals:['package.json dependency turbo']}
      : workspace
        ? {status:'INFERRED',value:'npm/yarn/pnpm workspaces',signals:['package.json workspaces declaration']}
        : manifest
          ? {status:'INFERRED',value:'single-package repository',signals:['package.json has no workspace declaration']}
          : makeUnknown();

  return {
    schema:'witness-architecture-evidence.v1',
    version:1,
    framework: frontendFramework,
    frontendArchitecture: frontendFramework.value
      ? {...frontendFramework}
      : makeUnknown(),
    backendArchitecture: backendFramework,
    runtime,
    bundler,
    apiStyle,
    dataLayer: dataSignals.length
      ? {status:'INFERRED',value:dataSignals.map(x=>x.value),signals:dataSignals.map(x=>x.signal)}
      : makeUnknown(),
    repositoryShape: repoShape,
    source:{manifestPath:'package.json',available:Boolean(manifest)}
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
  let packageManifest = null;

  for (const file of selected) {
    const relative = path.relative(resolved, file).replaceAll(path.sep, '/');
    let content = '';
    try {
      const info = await fs.stat(file);
      if (info.size <= MAX_FILE_BYTES) content = await fs.readFile(file, 'utf8');
    } catch {}
    if (relative === 'package.json' && content) {
      try { packageManifest = JSON.parse(content); } catch {}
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
    architectureEvidence: inferArchitectureEvidence(packageManifest),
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

export async function getChangedFiles(repo, base = 'HEAD~1') {
  try {
    const { stdout } = await execFileAsync('git', ['diff', '--name-only', `${base}...HEAD`], { cwd: path.resolve(repo) });
    return stdout.split('\n').map(v => v.trim()).filter(Boolean);
  } catch {
    return [];
  }
}
