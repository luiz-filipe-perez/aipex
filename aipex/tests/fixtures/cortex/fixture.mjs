// Cortex fixtures (Spec 023 §6): temp HOME and workspace, invented harnesses (h-a, h-b, h-c), models, accounts and
// sessions. No network, no real harness, no Agentistics. Not a test file itself.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { setup } from '../../config-fixture.mjs';
import { CATALOG, acct } from '../router/fixture.mjs';
import { wsPath, userPath } from '../../../scripts/lib/paths.mjs';
import { cli } from '../../../scripts/cortex.mjs';
import { isolatedEnv } from '../agentistics/env.mjs';

// The live-sessions stub runs once per `open`: `cat` starts in milliseconds, a Node child does not on a loaded machine and the
// 5 s limit on that command then turned a slow start into "live sessions unknown" (the flaky A2 on Node 18). Node stays for Windows.
const liveCommand = (stub, file) => (process.platform === 'win32' ? [process.execPath, stub] : ['cat', file]);

export const NOW = '2026-11-24T14:05:00Z';
export { acct };

/** A 017 observation that reads as band `clear` (or `stop` with `blocked`) for the account of harness `h`. */
export const clearObs = (s, h, { blocked = false, at = NOW } = {}) => ({
  origin: 'manual', harness: h, accountRef: s.accountId(h), observedAt: at, confidence: 'declared', blocked,
  windows: [{ id: 'none', kind: 'none' }],
});

/**
 * A workspace with layout 1, the router catalog, accounts on h-a and h-b, roles and a live-sessions stub.
 * `roles`: `[{ id, role, superior?, replaced_by? }]`; `live`: ids the stub prints; `policy`, `config`: user layer files.
 */
export function world({ roles = [], live = [], accounts = [acct('h-a', 'subscription'), acct('h-b', 'subscription')], policy, config = {}, ledger = [], limits, git = false } = {}) {
  const liveFile = 'live.txt';
  const f = {
    'user:accounts': { accounts }, 'user:catalog': CATALOG, 'ws:layout': { layout: 1 },
    'user:policy': { leadership: { harness: 'h-a' }, ...(policy || {}) },
  };
  const s = setup(f);
  const stub = path.join(s.root, 'live.mjs');
  fs.writeFileSync(stub, `import fs from 'node:fs';\nprocess.stdout.write(fs.readFileSync(${JSON.stringify(path.join(s.root, liveFile))}, 'utf8'));\n`);
  fs.writeFileSync(path.join(s.root, liveFile), live.join('\n'));
  fs.mkdirSync(path.dirname(userPath(s.env, 'config')), { recursive: true });
  fs.writeFileSync(userPath(s.env, 'config'), JSON.stringify({ agentistics: { mode: 'off' }, ...config, liveSessionsCommand: liveCommand(stub, path.join(s.root, liveFile)) }));
  s.env = { ...isolatedEnv(), ...s.env, AIPEX_NOW: NOW, AIPEX_WORKSPACE: s.ws, AIPEX_LANG: 'en' };
  delete s.env.AIPEX_SESSION_ID;
  s.setLive = (ids) => fs.writeFileSync(path.join(s.root, liveFile), ids.join('\n'));
  s.setRole = (r) => {
    const f2 = path.join(wsPath(s.ws, 'roles'), `${r.id}.json`);
    fs.mkdirSync(path.dirname(f2), { recursive: true });
    fs.writeFileSync(f2, JSON.stringify({ product: 'P', front: '', superior: '', since: NOW, ...r }));
  };
  for (const r of roles) s.setRole(r);
  s.accountId = (h) => {
    const r = spawnSync(process.execPath, ['-e', `import('${new URL('../../../scripts/lib/config-core.mjs', import.meta.url).href}').then((m) => { const e = m.loadEffectiveConfig({ workspace: ${JSON.stringify(s.ws)}, env: ${JSON.stringify(s.env)} }); process.stdout.write(e.effective.accounts.find((a) => a.harness === ${JSON.stringify(h)}).id); })`], { encoding: 'utf8' });
    return r.stdout;
  };
  s.setLimits = (obs) => {
    fs.mkdirSync(path.dirname(userPath(s.env, 'limits')), { recursive: true });
    fs.writeFileSync(userPath(s.env, 'limits'), JSON.stringify({ schema: 'aipex/limits/1', observations: obs }));
  };
  if (limits !== undefined) s.setLimits(typeof limits === 'function' ? limits(s) : limits);
  if (ledger.length) {
    fs.mkdirSync(path.dirname(wsPath(s.ws, 'ledger')), { recursive: true });
    fs.writeFileSync(wsPath(s.ws, 'ledger'), ledger.map((l) => JSON.stringify(l)).join('\n') + '\n');
  }
  if (git) {
    const g = (...a) => spawnSync('git', ['-C', s.ws, '-c', 'user.email=t@example.invalid', '-c', 'user.name=t', ...a], { encoding: 'utf8' });
    g('init', '-q');
    fs.writeFileSync(path.join(s.ws, '.gitignore'), '.aipex/\n');
    fs.writeFileSync(path.join(s.ws, 'app.txt'), 'one\n');
    g('add', '.');
    g('commit', '-q', '-m', 'init');
  }
  return s;
}

/** Runs `aipex cortex` in-process. */
export function run(s, argv, { as, env = {}, stdin = '', now } = {}) {
  const out = [];
  const errs = [];
  const e = { ...s.env, ...(as ? { AIPEX_SESSION_ID: as } : {}), ...(now ? { AIPEX_NOW: now } : {}), ...env };
  const code = cli(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: e, stdin: () => stdin });
  const text = out.join('\n');
  return { code, out: text, errs: errs.join('\n'), json: () => JSON.parse(text) };
}

export const ledger = (s) => { try { return fs.readFileSync(wsPath(s.ws, 'ledger'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

export const REPORT = [
  '# Recommendation', 'Use the queue.', '', '## Alternatives', '- polling: slower', '', '## Risks', '- backlog: watch depth', '',
  '## Confidence', 'medium, one run only', '', '## Check next', '- load test', '', '## Usage', 'tokens 1000 measured; cost 0.10 usd estimated; minutes 4 measured', '',
].join('\n');

/** Opens a consult and returns its id (asserting exit 0 is the caller's job). */
export const open = (s, as, extra = [], opts = {}) => run(s, ['open', '--question', 'Which queue design?', '--trigger', 'T2', '--json', ...extra], { as, ...opts });
