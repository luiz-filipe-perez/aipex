// Onboarding fixtures: invented harnesses (h-a, h-b, h-c), a temp user dir, workspace and PATH. Not a test file itself.
// Prompts are fed through an injected line list; the approval token goes to an injected terminal, never a real TTY.
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './config-fixture.mjs';
import { CATALOG, NOW } from './fixtures/router/fixture.mjs';
import { cli as init } from '../scripts/init.mjs';
import { cli as account } from '../scripts/account.mjs';

export { NOW };
export const PLANS = {
  schema: 'aipex/plans/1', version: 1,
  harnesses: {
    'h-a': { offers: [
      { id: 'plan-s', label: 'monthly plan with 5-hour window', billing: 'subscription', windows: ['5h', 'week'], capacityUnits: 1, source: 'fixture', checkedAt: '2026-11-20' },
      { id: 'plan-m', label: 'larger monthly plan', billing: 'subscription', windows: ['5h', 'week'], capacityUnits: 5, source: 'fixture', checkedAt: '2026-11-20' },
    ] },
  },
};

/** A world: temp home, workspace (layout 1) and a PATH folder holding an executable file per detected harness. */
export function world({ detect = ['h-a', 'h-b'], files = {}, env = {}, layout = true } = {}) {
  const s = setup({ 'user:catalog': CATALOG, 'user:plans': PLANS, ...(layout ? { 'ws:layout': { layout: 1 } } : {}), ...files });
  const bin = path.join(s.root, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  for (const h of detect) { const f = path.join(bin, h); fs.writeFileSync(f, '#!/bin/sh\n'); fs.chmodSync(f, 0o755); }
  s.env = { ...s.env, PATH: bin, AIPEX_NOW: NOW, AIPEX_WORKSPACE: s.ws, LANG: 'en_US.UTF-8', ...env };
  s.terminal = [];
  return s;
}

const harness = (fn) => (s, argv, { input, env, terminal = true } = {}) => {
  const out = []; const errs = [];
  const writer = terminal === true ? () => (t) => s.terminal.push(t) : terminal === false ? () => null : terminal;
  const code = fn(argv, { log: (x) => out.push(x), err: (x) => errs.push(x), env: { ...s.env, ...(env || {}) }, input, terminal: writer });
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
};
export const runInit = harness(init);
export const runAccount = harness(account);

export const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
export const tree = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).sort().join('|') : '');
export const readAll = (dir) => (fs.existsSync(dir)
  ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath ?? e.path, e.name), 'utf8')).join('\n')
  : '');
export const tokenOf = (s) => { const m = /AIPEX_HUMAN_APPROVAL=(\S+)/.exec(s.terminal.join('')); return m ? m[1] : null; };
