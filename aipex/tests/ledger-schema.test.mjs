// Spec 044 R6 (N2): every new ledger line carries `schema: "aipex/ledger/1"`; every reader accepts lines with and without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setup } from './config-fixture.mjs';
import { cli as route } from '../scripts/route.mjs';
import { cli as limits } from '../scripts/limits.mjs';
import { cli as spend } from '../scripts/spend.mjs';
import { cli as learn } from '../scripts/learn.mjs';
import { cli as status } from '../scripts/status.mjs';
import { cli as value } from '../scripts/value.mjs';
import { wsPath } from '../scripts/lib/paths.mjs';
import { CATALOG, NOW, acct } from './fixtures/router/fixture.mjs';

const mk = () => {
  const s = setup({ 'user:accounts': { accounts: [acct('h-a', 'subscription')] }, 'user:catalog': CATALOG, 'ws:layout': { layout: 1 } });
  s.env = { ...s.env, AIPEX_NOW: NOW, AIPEX_WORKSPACE: s.ws, LANG: 'en_US.UTF-8', AIPEX_LANG: 'en' };
  return s;
};
const run = (fn, argv, s) => { const out = []; const err = []; const code = fn(argv, { log: (x) => out.push(x), err: (x) => err.push(x), env: s.env }); return { code, out: out.join('\n'), err: err.join('\n') }; };

test('new ledger lines (decision and outcome) carry the schema', () => {
  const s = mk();
  const id = JSON.parse(run(route, ['--kind', 'docs', '--json'], s).out).data.id;
  run(route, ['outcome', '--id', id, '--result', 'ok', '--tokens', '100', '--json'], s);
  const lines = fs.readFileSync(wsPath(s.ws, 'ledger'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.ok(lines.length >= 2);
  assert.ok(lines.every((l) => l.schema === 'aipex/ledger/1'), JSON.stringify(lines.map((l) => l.schema)));
});

test('every ledger reader gives the same answer with and without the schema field on the lines', () => {
  const s = mk();
  const id = JSON.parse(run(route, ['--kind', 'docs', '--json'], s).out).data.id;
  run(route, ['outcome', '--id', id, '--result', 'ok', '--tokens', '100', '--json'], s);
  const file = wsPath(s.ws, 'ledger');
  const stamped = fs.readFileSync(file, 'utf8');
  const bare = stamped.split('\n').filter(Boolean).map((l) => { const j = JSON.parse(l); delete j.schema; return JSON.stringify(j); }).join('\n') + '\n';
  assert.notEqual(stamped, bare);
  const cmds = [[limits, ['--json']], [spend, ['--json']], [learn, ['status', '--json']], [status, ['--json']], [value, ['list', '--json']], [route, ['--kind', 'docs', '--dry-run', '--json']]];
  const answers = (text) => { fs.writeFileSync(file, text); return cmds.map(([fn, a]) => { const r = run(fn, a, s); return [r.code, r.out.replace(/"id": "[^"]*"/g, '"id": "_"')]; }); };
  const a = answers(stamped);
  const b = answers(bare);
  assert.deepEqual(a, b);
  assert.ok(a.every(([code]) => code === 0), JSON.stringify(a.map((x) => x[0])));
});
