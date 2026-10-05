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

  for (const file of selected) {
    const relative = path.relative(resolved, file).replaceAll(path.sep, '/');
    let content = '';
    try {
      const info = await fs.stat(file);
      if (info.size <= MAX_FILE_BYTES) content = await fs.readFile(file, 'utf8');
    } catch {}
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
