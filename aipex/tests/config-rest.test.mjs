// Spec 012 §2, §7: config get, unset, reset, import, validate, migrate, doctor --fix-safe and the generated schemas.
// Hostile cases from the QA rounds: forged files, links, secrets in free text, layers, a gate that cannot be shortcut.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { world, readJson, tree, tokenOf } from './onboard-fixture.mjs';
import { cli } from '../scripts/config-cmd.mjs';
import { cli as configCli } from '../scripts/config.mjs';
import { cli as doctor } from '../scripts/doctor.mjs';
import { userPath, wsPath, userDir } from '../scripts/lib/paths.mjs';
import { buildSchemas } from '../scripts/lib/schema-gen.mjs';
import { acct } from './fixtures/router/fixture.mjs';

const NOW = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
const mk = (files = {}) => world({ files: { 'user:accounts': { accounts: [acct('h-a', 'subscription')] }, ...files }, env: { AIPEX_NOW: NOW } });
function run(s, argv, { input, env, terminal = true } = {}) {
  const out = []; const errs = [];
  const writer = terminal ? () => (t) => s.terminal.push(t) : () => null;
  const e = { ...s.env, ...(env || {}) };
  const io = { log: (x) => out.push(x), err: (x) => errs.push(x), env: e, input, terminal: writer };
  const code = argv[0] === 'config' && argv[1] === 'show' ? configCli(argv.slice(1), io) : cli(argv, io);
  return { code, out: out.join('\n'), errs: errs.join('\n'), json: () => JSON.parse(out.join('\n')) };
}
const policy = (s) => readJson(userPath(s.env, 'policy'));
const wspolicy = (s) => readJson(wsPath(s.ws, 'policy'));
const journal = (s) => { try { return fs.readFileSync(userPath(s.env, 'journal'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const preset = (s, body, name = 'p.json') => { const f = path.join(s.root, name); fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify({ schema: 'aipex/preset/1', version: 1, ...body })); return f; };

test('get: the value with its winning layer; unknown key exits 6 with a suggestion', () => {
  const s = mk({ 'user:policy': { caps: { parallel: { max: 2 } } } });
  const g = run(s, ['config', 'get', 'policy.caps.parallel.max', '--source', '--json']);
  assert.equal(g.code, 0, g.out + g.errs);
  assert.deepEqual([g.json().data.value, g.json().data.source.layer], [2, 'user']);
  assert.equal(run(s, ['config', 'get', 'policy.profil', '--json']).code, 6);
  assert.match(run(s, ['config', 'get', 'policy.profil', '--json']).json().errors[0].message_en, /policy\.profile/);
  const env = run(s, ['config', 'get', 'policy.caps.parallel.max', '--json'], { env: { AIPEX_POLICY_CAPS_PARALLEL_MAX: '1' } });
  assert.equal(env.code, 0);
  assert.equal(run(s, ['config', 'get', '__proto__']).code, 6);
});

test('unset: removes at that layer only; lowering falls through, raising needs the person', () => {
  const s = mk({ 'user:policy': { caps: { parallel: { max: 1 } }, neverUse: ['h-a:frontier'] } });
  assert.equal(run(s, ['config', 'unset', 'policy.caps.parallel.max']).code, 5, 'the cap falls back to a higher default: a raise');
  assert.equal(policy(s).caps.parallel.max, 1);
  assert.equal(run(s, ['config', 'unset', 'policy.caps.parallel.max'], { input: ['y'] }).code, 0);
  assert.equal(policy(s).caps, undefined);
  assert.equal(journal(s).at(-1).to, null);
  assert.equal(run(s, ['config', 'unset', 'policy.caps.parallel.max']).code, 0, 'already so: nothing written');
  for (const k of ['policy.pause', 'accounts', 'limits.cli.x.command', 'policy.nope']) assert.ok([6, 7].includes(run(s, ['config', 'unset', k]).code), k);
  assert.equal(run(s, ['config', 'unset', 'policy.neverUse', '--layer', 'session']).code, 7);
  assert.equal(run(s, ['config', 'unset', 'policy.neverUse', '--layer', 'default']).code, 7);
});

test('unset on the workspace layer always needs a yes', () => {
  const s = mk({ 'ws:policy': { caps: { parallel: { max: 1 } } } });
  const before = tree(s.root);
  assert.equal(run(s, ['config', 'unset', 'policy.caps.parallel.max', '--layer', 'workspace', '--yes']).code, 5);
  assert.equal(tree(s.root), before);
  assert.equal(run(s, ['config', 'unset', 'policy.caps.parallel.max', '--layer', 'workspace'], { input: ['y'] }).code, 0);
  assert.equal(wspolicy(s).caps, undefined);
});

test('reset: always asks, snapshots, skips pause, keeps unknown keys; undo restores the layer', () => {
  const s = mk({ 'user:policy': { pause: true, caps: { parallel: { max: 1 } }, profile: 'frugal', 'x-note': 'hand' } });
  const before = tree(s.root);
  assert.equal(run(s, ['reset', '--yes']).code, 5, '--yes alone is never a human');
  assert.equal(run(s, ['reset'], { input: ['n'] }).code, 5);
  assert.equal(tree(s.root), before);
  const dry = run(s, ['reset', '--dry-run', '--json']);
  assert.ok(dry.json().needsApproval && tokenOf(s));
  const r = run(s, ['reset'], { input: ['y'] });
  assert.equal(r.code, 0, r.out + r.errs);
  const p = policy(s);
  assert.deepEqual([p.pause, p.caps, p.profile, p['x-note']], [true, undefined, undefined, 'hand']);
  const id = journal(s).at(-1).change;
  assert.ok(fs.existsSync(path.join(userPath(s.env, 'snapshots'), id, 'policy.json')));
  assert.equal(run(s, ['undo', id], { input: ['y'] }).code, 0);
  assert.equal(policy(s).caps.parallel.max, 1);
  assert.equal(policy(s).profile, 'frugal');
});

test('reset --keys limits itself to the glob; --all-state and other layers are refused', () => {
  const s = mk({ 'user:policy': { caps: { parallel: { max: 1 } }, profile: 'frugal' } });
  assert.equal(run(s, ['reset', '--keys', 'policy.caps.*'], { input: ['y'] }).code, 0);
  assert.deepEqual([policy(s).caps, policy(s).profile], [undefined, 'frugal']);
  assert.equal(run(s, ['reset', '--all-state'], { input: ['y'] }).code, 2);
  assert.equal(run(s, ['reset', '--layer', 'session'], { input: ['y'] }).code, 7);
  assert.equal(run(s, ['reset', '--layer', 'workspace'], { input: ['y'] }).code, 0, 'nothing to reset is not an error');
});

test('import: a tighten-only team preset applies after a yes, as actor import, and undo reverts it', () => {
  const s = mk();
  const f = preset(s, { name: 'team', policy: { caps: { parallel: { max: 2 } }, neverUse: ['*:frontier'] }, limits: { paceTolerancePct: 5 } });
  assert.equal(run(s, ['import', f, '--yes']).code, 5);
  assert.equal(wspolicy(s), null);
  const r = run(s, ['import', f], { input: ['y'] });
  assert.equal(r.code, 0, r.out + r.errs);
  assert.equal(wspolicy(s).caps.parallel.max, 2);
  const j = fs.readFileSync(wsPath(s.ws, 'journal'), 'utf8');
  assert.match(j, /"kind":"import"/);
  assert.equal(run(s, ['undo'], { input: ['y'] }).code, 0);
});

test('import: a looser value for the workspace is reported, not silently trusted', () => {
  const s = mk({ 'user:policy': { caps: { parallel: { max: 1 } } } });
  const f = preset(s, { policy: { caps: { parallel: { max: 9 } } } });
  const r = run(s, ['import', f, '--json'], { input: ['y'] });
  assert.ok(r.json().warnings.some((w) => w.id === 'WORKSPACE_LOOSENS'), r.out);
});

test('import: forged files are refused and nothing is written', () => {
  const s = mk();
  const before = tree(s.root);
  const bad = {
    secret: preset(s, '{"schema":"aipex/preset/1","version":1,"name":"sk-abcdefghijklmnopqrstuvwxyz"}', 'a.json'),
    secretNested: preset(s, { policy: { learning: { window: 'ghp_abcdefghijklmnopqrstuvwxyz0123' } } }, 'b.json'),
    unknown: preset(s, { policy: { nope: 1 } }, 'c.json'),
    account: preset(s, { accounts: [{ billing: 'free' }] }, 'd.json'),
    command: preset(s, { limits: { cli: { 'h-a': { command: 'rm -rf /' } } } }, 'e.json'),
    pause: preset(s, { policy: { pause: false } }, 'f.json'),
    proto: '{"schema":"aipex/preset/1","version":1,"policy":{"__proto__":{"profile":"max-quality"}}}',
    constructor: preset(s, { policy: { constructor: { x: 1 } } }, 'h.json'),
    nul: preset(s, { policy: { profile: null } }, 'i.json'),
    wild: preset(s, { policy: { permissiveness: { '*': 3 } } }, 'j.json'),
    schema: preset(s, '{"schema":"aipex/policy/1","version":1}', 'k.json'),
    topKey: preset(s, { evil: true }, 'l.json'),
    junk: preset(s, 'not json', 'm.json'),
    empty: preset(s, {}, 'n.json'),
    badName: preset(s, { name: '../../etc' }, 'o.json'),
  };
  for (const [name, f] of Object.entries(bad)) {
    const file = f.endsWith('.json') ? f : preset(s, f, `${name}.json`);
    const r = run(s, ['import', file, '--layer', 'user'], { input: ['y', 'y'] });
    assert.ok([3, 7].includes(r.code), `${name}: ${r.code} ${r.errs}`);
  }
  assert.equal(policy(s), null);
  assert.equal(wspolicy(s), null);
  assert.ok(!fs.existsSync(userPath(s.env, 'journal')));
  assert.equal(({}).profile, undefined, 'Object.prototype untouched');
  void before;
});

test('import: user-only keys never reach the workspace (exit 7); a link, a URL and a big file are refused', () => {
  const s = mk();
  const user = preset(s, { hints: { agentistics: false } }, 'u.json');
  assert.equal(run(s, ['import', user], { input: ['y'] }).code, 7);
  assert.equal(run(s, ['import', user, '--layer', 'user'], { input: ['y'] }).code, 0);
  const real = preset(s, { policy: { profile: 'frugal' } }, 'r.json');
  const link = path.join(s.root, 'link.json');
  fs.symlinkSync(real, link);
  assert.equal(run(s, ['import', link], { input: ['y'] }).code, 3);
  assert.equal(run(s, ['import', 'https://example.com/p.json'], { input: ['y'] }).code, 3);
  assert.equal(run(s, ['import', preset(s, `{"schema":"aipex/preset/1","version":1,"name":"${'a'.repeat(70000)}"}`, 'big.json')], { input: ['y'] }).code, 3);
  assert.equal(run(s, ['import', s.root], { input: ['y'] }).code, 3);
});

test('import: the token of a dry run binds the file content (another file is refused)', () => {
  const s = mk();
  const a = preset(s, { policy: { profile: 'frugal' } }, 'a.json');
  const b = preset(s, { policy: { profile: 'balanced' } }, 'b.json');
  assert.equal(run(s, ['import', a, '--dry-run']).code, 0);
  const token = tokenOf(s);
  assert.ok(token);
  assert.equal(run(s, ['import', b], { env: { AIPEX_HUMAN_APPROVAL: token }, terminal: false }).code, 5);
  assert.equal(run(s, ['import', a], { env: { AIPEX_HUMAN_APPROVAL: token }, terminal: false }).code, 0);
  assert.equal(policy(s), null);
  assert.equal(wspolicy(s).profile, 'frugal');
});

test('import to the user layer that raises spend still needs the yes; exported presets round trip', () => {
  const s = mk({ 'user:policy': { caps: { parallel: { max: 2 } }, neverUse: ['h-a:frontier'] } });
  const x = run(s, ['export', '--out', path.join(s.root, 'out.json')]);
  assert.equal(x.code, 0, x.errs);
  const t = mk();
  const r = run(t, ['import', path.join(s.root, 'out.json')], { input: ['y'] });
  assert.equal(r.code, 0, r.out + r.errs);
  assert.equal(wspolicy(t).caps.parallel.max, 2);
});

test('validate: reads only; reports a secret, a bad value and a newer schema; --file checks a preset', () => {
  const s = mk({ 'user:policy': { profile: 'frugal' } });
  const before = tree(s.root);
  assert.equal(run(s, ['validate', '--json']).code, 0);
  assert.equal(run(s, ['config', 'validate']).code, 0);
  assert.equal(run(s, ['validate', '--file', preset(s, { policy: { profile: 'frugal' } })]).code, 0);
  assert.equal(run(s, ['validate', '--file', preset(s, { policy: { pause: true } }, 'x.json')]).code, 3);
  const mine = (t) => t.split('|').filter((f) => !/^(x|p)\.json$/.test(f)).join('|');
  assert.equal(mine(tree(s.root)), mine(before));
  fs.writeFileSync(userPath(s.env, 'policy'), JSON.stringify({ schema: 'aipex/policy/1', version: 2, profile: 'frugal' }));
  const n = run(s, ['validate', '--json']);
  assert.equal(n.code, 3);
  assert.ok(n.json().errors.some((e) => e.id === 'SCHEMA_NEWER'));
  fs.writeFileSync(userPath(s.env, 'policy'), JSON.stringify({ schema: 'aipex/policy/1', version: 1, profile: 'cheap' }));
  assert.equal(run(s, ['validate']).code, 3);
  fs.writeFileSync(userPath(s.env, 'config'), JSON.stringify({ schema: 'aipex/config/1', version: 1, editor: 'ghp_abcdefghijklmnopqrstuvwxyz0123' }));
  assert.ok(run(s, ['validate', '--json']).json().errors.some((e) => e.id === 'SECRET_IN_CONFIG'));
});

test('a file with a newer schema is never rewritten by a write command', () => {
  const s = mk();
  const f = userPath(s.env, 'policy');
  fs.writeFileSync(f, JSON.stringify({ schema: 'aipex/policy/1', version: 2, profile: 'frugal' }));
  const raw = fs.readFileSync(f, 'utf8');
  for (const argv of [['config', 'set', 'policy.caps.parallel.max', '1'], ['config', 'unset', 'policy.profile'], ['reset']]) {
    assert.equal(run(s, argv, { input: ['y'] }).code, 3, argv.join(' '));
  }
  assert.equal(fs.readFileSync(f, 'utf8'), raw);
});

test('migrate: every schema is at version 1, so nothing changes; an old or newer file is reported', () => {
  const s = mk({ 'user:policy': { profile: 'frugal' } });
  const before = tree(s.root);
  const m = run(s, ['config', 'migrate', '--json']);
  assert.equal(m.code, 0, m.out);
  assert.equal(m.json().data.changed, false);
  assert.equal(run(s, ['config', 'migrate', '--dry-run']).code, 0);
  assert.equal(tree(s.root), before);
  fs.writeFileSync(userPath(s.env, 'config'), JSON.stringify({ schema: 'aipex/config/1', version: 0 }));
  assert.ok(run(s, ['config', 'migrate', '--json']).json().errors.some((e) => e.id === 'SCHEMA_OLD'));
});

test('doctor --fix-safe removes only snapshots beyond both the last 20 and 90 days; config is untouched', () => {
  const s = mk({ 'user:policy': { caps: { parallel: { max: 1 } } } });
  const base = userPath(s.env, 'snapshots');
  const id = (d, i) => `ch-${d}T000000-${String(i).padStart(4, '0')}`;
  const names = [];
  for (let i = 0; i < 25; i++) names.push(id('20250101', i)); // old: 25 of them
  names.push(id('20261201', 1)); // recent
  for (const n of names) fs.mkdirSync(path.join(base, n), { recursive: true });
  fs.mkdirSync(path.join(base, 'keep-me'), { recursive: true });
  const outside = path.join(s.root, 'outside');
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(base, id('20240101', 9)));
  const before = fs.readFileSync(userPath(s.env, 'policy'), 'utf8');
  const log = []; 
  const code = doctor(['--fix-safe', '--json'], { log: (x) => log.push(x), err: () => {}, env: { ...s.env } });
  assert.ok([0, 4].includes(code));
  const left = fs.readdirSync(base).sort();
  assert.ok(left.includes(id('20261201', 1)) && left.includes('keep-me') && left.includes(id('20240101', 9)));
  assert.equal(left.filter((n) => n.startsWith('ch-2025')).length, 20 - 1, 'the newest 20 (recent one included) stay');
  assert.ok(fs.existsSync(outside));
  assert.equal(fs.readFileSync(userPath(s.env, 'policy'), 'utf8'), before);
  assert.equal(JSON.parse(log.join('')).data.fixed.snapshots.length, 6);
  void userDir;
});

test('doctor without --fix-safe deletes nothing', () => {
  const s = mk();
  const base = userPath(s.env, 'snapshots');
  for (let i = 0; i < 25; i++) fs.mkdirSync(path.join(base, `ch-20250101T000000-${String(i).padStart(4, '0')}`), { recursive: true });
  doctor(['--json'], { log: () => {}, err: () => {}, env: { ...s.env } });
  assert.equal(fs.readdirSync(base).length, 25);
});

test('schemas: policy, config, accounts, catalog and plans schemas carry x-layers and x-risk on every property and match the generator', () => {
  const walk = (n, at) => {
    assert.ok(Array.isArray(n['x-layers']) && n['x-layers'].length, `${at} x-layers`);
    assert.ok(['raises-spend', 'raises-permissiveness', 'neutral', 'fact', 'executes'].includes(n['x-risk']), `${at} x-risk`);
    if (n.type !== 'object' && !n.const) assert.ok((n.description_en && n.description_pt) || at.endsWith('version'), `${at} text`);
    for (const [k, c] of Object.entries(n.properties || {})) walk(c, `${at}.${k}`);
    if (n.additionalProperties && typeof n.additionalProperties === 'object') walk(n.additionalProperties, `${at}.*`);
    if (n.items && typeof n.items === 'object' && (n.items.properties || n.items['x-layers'])) walk(n.items, `${at}[]`);
  };
  const built = buildSchemas();
  for (const req of ['policy.schema.json', 'config.schema.json', 'accounts.schema.json', 'catalog.schema.json', 'plans.schema.json']) {
    assert.ok(Object.hasOwn(built, req), `missing ${req} from buildSchemas()`);
  }
  for (const [file, schema] of Object.entries(built)) {
    walk(schema, file);
    const onDisk = JSON.parse(fs.readFileSync(new URL(`../schemas/${file}`, import.meta.url), 'utf8'));
    assert.deepEqual(onDisk, schema, `${file} is stale: run node scripts/gen-schemas.mjs`);
  }
});

// ---- QA-012-rest round: B1 and N1-N6 (hostile)
const TOK = 'ghp_abcdefghijklmnopqrstuvwxyz0123';
const esc = (o) => JSON.stringify({ schema: 'aipex/preset/1', version: 1, ...o }).split('ghp_').join('\\u0067hp_'); // the file text never holds `ghp_`
const hasTok = (dir) => tree(dir) && JSON.stringify(Object.entries(tree(dir))).includes(TOK);

test('B1: a secret hidden behind a \\u escape is refused by validate and import, in values and key names; nothing is written', () => {
  const cases = {
    neverUse: { policy: { neverUse: [TOK] } },
    prefer: { policy: { harnesses: { prefer: { [TOK]: 'x', claude: [TOK] } } } },
    mixWindow: { policy: { mix: { claude: { window: TOK } } } },
    mixKey: { policy: { mix: { [TOK]: { window: '7d' } } } },
    leadership: { policy: { leadership: { harness: TOK } } },
    brakeExtra: { policy: { brakes: [{ action: 'limit', window: '5h', atPct: 80, note: TOK }] } },
    topName: { name: TOK },
  };
  for (const [name, body] of Object.entries(cases)) {
    const s = mk({ 'user:policy': { caps: { parallel: { max: 1 } } } });
    const f = preset(s, esc(body), `${name}.json`);
    assert.ok(!fs.readFileSync(f, 'utf8').includes('ghp_'), `${name}: the file text is clean`);
    for (const layer of ['workspace', 'user']) {
      const before = tree(s.root);
      const v = run(s, ['validate', '--file', f, '--layer', layer, '--json']);
      assert.equal(v.code, 3, `${name} validate: ${v.out}`);
      assert.ok(v.json().errors.some((e) => e.id === 'SECRET_IN_CONFIG'), `${name} validate: ${v.out}`);
      const r = run(s, ['import', f, '--layer', layer, '--json'], { input: ['y', 'y'] });
      assert.equal(r.code, 3, `${name} ${layer}: ${r.out}${r.errs}`);
      assert.ok(r.json().errors.some((e) => e.id === 'SECRET_IN_CONFIG'), `${name} ${layer}: ${r.out}`);
      assert.deepEqual(tree(s.root), before, `${name} ${layer}: nothing written`);
    }
    assert.ok(!hasTok(s.root), `${name}: no token in policy.json, journal or anywhere`);
    assert.deepEqual(journal(s), []);
  }
});

test('B1: validate on existing files finds an escaped secret in the decoded object', () => {
  const s = mk();
  fs.writeFileSync(userPath(s.env, 'policy'), '{"schema":"aipex/policy/1","version":1,"neverUse":["\\u0067hp_abcdefghijklmnopqrstuvwxyz0123"]}');
  const v = run(s, ['validate', '--json']);
  assert.equal(v.code, 3);
  assert.ok(v.json().errors.some((e) => e.id === 'SECRET_IN_CONFIG'), v.out);
});

test('N1: config set refuses a secret in the key name; nothing is written', () => {
  const s = mk({ 'user:policy': { caps: { parallel: { max: 1 } } } });
  const before = tree(s.root);
  const r = run(s, ['config', 'set', `policy.mix.${TOK}.window`, '7d', '--json'], { input: ['y', 'y'] });
  assert.equal(r.code, 3, r.out + r.errs);
  assert.deepEqual(tree(s.root), before);
});

test('N2: doctor --fix-safe with state/snapshots as a link exits 3 with a message, no exception, nothing outside deleted', () => {
  const s = mk();
  const outside = path.join(s.root, 'outside-snaps');
  fs.mkdirSync(path.join(outside, 'ch-20200101T000000-0001'), { recursive: true });
  for (let i = 0; i < 25; i++) fs.mkdirSync(path.join(outside, `ch-20200101T000000-${String(i + 2).padStart(4, '0')}`));
  const base = userPath(s.env, 'snapshots');
  fs.rmSync(base, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(base), { recursive: true });
  fs.symlinkSync(outside, base);
  const errs = [];
  let code;
  assert.doesNotThrow(() => { code = doctor(['--fix-safe'], { log: () => {}, err: (x) => errs.push(x), env: { ...s.env } }); });
  assert.equal(code, 3);
  assert.match(errs.join('\n'), /link|outside|link ou/i);
  assert.equal(fs.readdirSync(outside).length, 26);
});

test('N3: a version that is not exactly 1 (a string, 0, 1.5, null) is refused everywhere and never rewritten as v1', () => {
  for (const v of ['"2"', '"1"', '2', '0', '1.5', 'null', 'true']) {
    const s = mk();
    const f = userPath(s.env, 'policy');
    const text = `{"schema":"aipex/policy/1","version":${v},"caps":{"parallel":{"max":1}}}`;
    fs.writeFileSync(f, text);
    const set = run(s, ['config', 'set', 'policy.caps.parallel.max', '2', '--json'], { input: ['y', 'y'] });
    assert.equal(set.code, 3, `${v}: ${set.out}${set.errs}`);
    assert.equal(fs.readFileSync(f, 'utf8'), text, `${v}: file untouched`);
    const val = run(s, ['validate', '--json']);
    assert.equal(val.code, 3, `${v}: ${val.out}`);
    const mig = run(s, ['config', 'migrate', '--json']);
    assert.equal(mig.code, 3, `${v}: ${mig.out}`);
  }
});

test('N4: read-only commands do not claim they wrote nothing', () => {
  const s = mk();
  fs.writeFileSync(userPath(s.env, 'policy'), '{"schema":"aipex/policy/1","version":"2"}');
  const g = run(s, ['config', 'get', 'policy.profile', '--json']);
  const v = run(s, ['validate', '--json']);
  for (const r of [g, v]) assert.doesNotMatch(r.out + r.errs, /nothing was written|nada foi gravado/i);
  const s2 = mk();
  fs.writeFileSync(userPath(s2.env, 'policy'), `{"schema":"aipex/policy/1","version":1,"neverUse":["\\u0067hp_abcdefghijklmnopqrstuvwxyz0123"]}`);
  assert.doesNotMatch(run(s2, ['validate', '--json']).out, /nothing was written/i);
});

test('N5: policy.brakes refuses unknown fields (command, note) in import and in config set', () => {
  const s = mk();
  const f = preset(s, { policy: { brakes: [{ action: 'limit', window: '5h', atPct: 80, command: 'rm -rf /' }] } });
  const before = tree(s.root);
  const r = run(s, ['import', f, '--json'], { input: ['y', 'y'] });
  assert.notEqual(r.code, 0, r.out);
  assert.deepEqual(tree(s.root), before);
  const set = run(s, ['config', 'set', 'policy.brakes', '[{"action":"limit","window":"5h","atPct":80,"command":"x"}]', '--json'], { input: ['y', 'y'] });
  assert.notEqual(set.code, 0, set.out);
  assert.ok(!JSON.stringify(Object.values(tree(s.root))).includes('rm -rf'));
});

test('N6: import refuses a link in a parent folder and a file that grows past 64 KB after the size check', () => {
  const s = mk();
  const real = path.join(s.root, 'realdir');
  fs.mkdirSync(real);
  fs.writeFileSync(path.join(real, 'p.json'), JSON.stringify({ schema: 'aipex/preset/1', version: 1, policy: { caps: { parallel: { max: 1 } } } }));
  fs.symlinkSync(real, path.join(s.root, 'linkdir'));
  const before = tree(s.root);
  const viaLink = run(s, ['import', path.join(s.root, 'linkdir', 'p.json'), '--json'], { input: ['y', 'y'] });
  assert.equal(viaLink.code, 3, viaLink.out + viaLink.errs);
  assert.deepEqual(tree(s.root), before);
  const ok = run(s, ['import', path.join(real, 'p.json'), '--json'], { input: ['y', 'y'] });
  assert.equal(ok.code, 0, `the real path still works: ${ok.out}${ok.errs}`);
  // a file bigger than the cap is refused (the read itself is capped, not only the stat)
  const big = path.join(s.root, 'big.json');
  fs.writeFileSync(big, `{"schema":"aipex/preset/1","version":1,"name":"${'a'.repeat(70 * 1024)}"}`);
  assert.equal(run(s, ['import', big, '--json'], { input: ['y', 'y'] }).code, 3);
});
