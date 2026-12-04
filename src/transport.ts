import type { RefMap, TransferOutcome } from './types';
const child = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

export const GICKUP_IMAGE = 'ghcr.io/cooperspencer/gickup@sha256:03426055edc52f21cca38ff1f40d357924d9e2fee10f5567b66b562b18c39e2a';

export function gitEnv(ghToken: string, glToken: string): Record<string, string> {
  const basic = (user: string, pass: string) => 'AUTHORIZATION: basic ' + Buffer.from(user + ':' + pass).toString('base64');
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: basic('x-access-token', ghToken),
    GIT_CONFIG_KEY_1: 'http.https://gitlab.com/.extraheader',
    GIT_CONFIG_VALUE_1: basic('oauth2', glToken),
  } as Record<string, string>;
}

export async function refs(url: string, env: Record<string, string>): Promise<RefMap> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const result = child.spawnSync('git', ['ls-remote', url], { env, encoding: 'utf8', timeout: 90000, maxBuffer: 8 * 1024 * 1024 });
    if (result.status === 0) {
      const found: RefMap = {};
      for (const line of result.stdout.split('\n')) {
        if (!line.includes('\t')) continue;
        const [sha, ref] = line.split('\t');
        if (ref.startsWith('refs/heads/') || ref.startsWith('refs/tags/')) found[ref] = sha;
      }
      return found;
    }
    const msg = String(result.stderr || result.error?.message || 'git ls-remote failed').split('\n')[0].slice(0, 180);
    if (attempt < 3 && /429|too many requests|502|503|504|timeout|connection reset/i.test(msg)) {
      await new Promise(resolve => setTimeout(resolve, 5000 * 2 ** attempt));
      continue;
    }
    throw new Error('Git remote inspection failed: ' + msg.replace(/\/\/[^\s@]+@/g, '//[redacted]@'));
  }
  throw new Error('Git retries exhausted');
}

export function quoteYaml(value: string): string {
  return JSON.stringify(value);
}

export function gickupConfig(owner: string, namespace: string, names: string[], excludes: string[]): string {
  const include = JSON.stringify(names);
  const ignored = JSON.stringify(excludes.filter(x => x.split('/')[0].toLowerCase() === owner.toLowerCase()).map(x => x.split('/')[1]));
  return `source:\n  github:\n    - token: GH_SOURCE_TOKEN\n      include: ${include}\n      includeorgs:\n        - ${quoteYaml(owner)}\n      exclude: ${ignored}\n      filter:\n        excludeforks: true\ndestination:\n  gitlab:\n    - token: GITLAB_TOKEN\n      user: ${quoteYaml(namespace)}\n      visibility:\n        repositories: private\n      force: false\n      mirror:\n        enabled: true\n`;
}

// Only a provider-specific push error tied to an exact included source is evidence.
export function rateLimitedRepos(output: string, owner: string, names: string[]): string[] {
  const allowed = new Map(names.map(name => [(owner + '/' + name).toLowerCase(), owner + '/' + name]));
  const limited = new Set<string>(), conflicting = new Set<string>();
  for (const line of output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').split(/\r?\n/)) {
    if (!/(?:^|\s)ERR(?:\s|$)/.test(line)) continue;
    const match = /(?:^|\s)url="?https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\.git"?(?:\s|$)/.exec(line);
    const name = match && allowed.get(match[1].toLowerCase());
    if (!name) continue;
    if (/\bstatus code: 429\b/.test(line) && /\bhttps:\/\/gitlab\.com\//.test(line) && /\bgit=push\b/.test(line) && /\bstage=gitlab\b/.test(line)) limited.add(name);
    else conflicting.add(name);
  }
  return [...limited].filter(name => !conflicting.has(name));
}

function printTransferOutput(output: string, tokens: string[]): void {
  let safe = output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\/\/[^\s@]+@/g, '//[redacted]@');
  for (const token of tokens.filter(Boolean)) {
    safe = safe.replaceAll(token, '[redacted]').replaceAll(encodeURIComponent(token), '[redacted]');
  }
  // Bound diagnostics and prefix external lines so they cannot become runner commands.
  const lines = safe.split(/\r?\n/).slice(-300);
  for (const line of lines) if (line) process.stdout.write('gickup: ' + line.replace(/[\x00-\x1f\x7f]/g, ' ') + '\n');
}

export function runGickup(owner: string, namespace: string, names: string[], excludes: string[], workspace: string, ghToken: string, glToken: string, timeoutMs: number): TransferOutcome {
  const directory = path.join(workspace, '.gickup-guard');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const configPath = path.join(directory, 'gickup-' + owner.toLowerCase() + '.yml');
  fs.writeFileSync(configPath, gickupConfig(owner, namespace, names, excludes), { mode: 0o600 });
  try {
    const result = child.spawnSync('docker', ['run', '--rm',
      '-e', 'GH_SOURCE_TOKEN', '-e', 'GITLAB_TOKEN',
      '--mount', 'type=bind,source=' + configPath + ',target=/gickup/conf.yml,readonly',
      GICKUP_IMAGE, '/gickup/conf.yml'], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024, timeout: timeoutMs,
        env: { ...process.env, GH_SOURCE_TOKEN: ghToken, GITLAB_TOKEN: glToken },
      });
    const output = String(result.stdout || '') + '\n' + String(result.stderr || '');
    printTransferOutput(output, [ghToken, glToken, Buffer.from('x-access-token:' + ghToken).toString('base64'), Buffer.from('oauth2:' + glToken).toString('base64')]);
    if (result.error || result.signal || typeof result.status !== 'number') return { failed: true, rateLimited: [] };
    return { failed: result.status !== 0, rateLimited: result.status === 0 ? [] : rateLimitedRepos(output, owner, names) };
  } finally {
    fs.rmSync(configPath, { force: true });
  }
}
