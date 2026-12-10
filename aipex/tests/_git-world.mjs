// Shared fixture for the git push-policy and trailer tests: a repo with its own HOME, global git config, AIPEx runtime and a bare remote.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTALL = path.join(ROOT, 'install.mjs');
const VER = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const mk = (p = 'aipex-gp-') => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), p));
/** Test secrets are built at run time so no secret-shaped literal sits in the repository. */
export const FAKE = { gh: () => `ghp_${'Ab1'.repeat(8)}`, aws: () => `AKIA${'Q7'.repeat(8)}`, term: 'acme-secreto' };

export function world({ remote = true, policy, lang = 'en' } = {}) {
  const home = mk('aipex-gp-home-');
  const dir = mk();
  const bare = mk('aipex-gp-bare-');
  const aipexHome = path.join(home, 'aipex-home');
  const rt = path.join(aipexHome, 'runtime', VER);
  fs.cpSync(path.join(ROOT, 'scripts'), path.join(rt, 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(rt, 'package.json'));
  const gcfg = path.join(home, 'gitconfig');
  fs.writeFileSync(gcfg, '[user]\n\temail = t@example.invalid\n\tname = T\n[init]\n\tdefaultBranch = main\n');
  const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config'), GIT_CONFIG_GLOBAL: gcfg, GIT_CONFIG_NOSYSTEM: '1', AIPEX_HOME: aipexHome, AIPEX_LANG: lang, AIPEX_PAIR_ANY: '', AIPEX_GIT_BRANCH_ANY: '', AIPEX_GIT_PUSH_ANY: '' };
  const run = (args, o = {}) => spawnSync('git', args, { cwd: o.cwd || dir, encoding: 'utf8', env: { ...env, ...o.env } });
  const git = (...a) => run(a);
  git('init', '-q', '-b', 'main');
  spawnSync('git', ['init', '-q', '--bare', bare], { env });
  if (remote) git('remote', 'add', 'origin', bare);
  const put = (rel, s) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };
  put('a.txt', 'a\n');
  git('add', '.'); git('commit', '-q', '-m', 'init');
  const writePolicy = (p) => put('.aipex/git-policy.json', JSON.stringify(p, null, 2));
  if (policy) writePolicy(policy);
  const aipex = (args, o = {}) => spawnSync(process.execPath, [INSTALL, ...args], { cwd: dir, encoding: 'utf8', env: { ...env, ...o.env } });
  const enable = () => aipex(['git', 'hooks', 'enable', '--local']);
  const commit = (rel, text, msg = 'c', o = {}) => { put(rel, text); git('add', '-A'); return run(['commit', '-q', '-m', msg], o); };
  const sha = (ref = 'HEAD') => git('rev-parse', ref).stdout.trim();
  const remoteRefs = () => spawnSync('git', ['ls-remote', bare], { encoding: 'utf8', env }).stdout.trim();
  return { home, dir, bare, env, git, run, put, aipex, enable, commit, sha, remoteRefs, writePolicy, commonDir: path.join(dir, '.git') };
}
export const PUSH_ON = (extra = {}) => ({ pushPolicy: { enabled: true, remotes: { origin: 'public' }, ...extra } });
