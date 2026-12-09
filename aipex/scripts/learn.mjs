// `aipex learn status|propose|apply|forget|cortex` (Spec 030). Read-only analysis of the workspace router ledger.
// Reports work from day one; `apply` stays refused with LEARN_GATE until the data gate of §8 is recorded in learned.json.
import fs from 'node:fs';
import { SchemaNewerError } from './lib/state-schema.mjs';
import { LANGS } from './lib/common-i18n.mjs';
import { findWorkspace } from './lib/common-workspace.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';
import { wsPath } from './lib/paths.mjs';
import { loadEffectiveConfig, nowMs } from './lib/config-core.mjs';
import { loadCatalog } from './lib/catalog.mjs';
import { staticFloorOf } from './lib/route-core.mjs';
import { proposeFloors, reconcileFloors, cortexReport, LEARNED_SCHEMA } from './lib/learn-core.mjs';
import { readLearned, writeLearned } from './lib/learn-io.mjs';
import { learnMessage } from './lib/learn-i18n.mjs';
import { requireLayout1 } from './migrate.mjs';

const USAGE = [
  'usage: aipex learn status [--json]',
  '       aipex learn propose [--window <n>d] [--json]',
  '       aipex learn apply --id <floor> --quote "<the person\'s words>" [--json]',
  '       aipex learn forget [--id <floor>] [--json]',
  '       aipex learn cortex [--json]',
  '       (every command takes --lang en|es|pt)',
].join('\n');
const LINE_MAX = 2048;
const VALUE = { '--window': 'window', '--id': 'id', '--quote': 'quote', '--lang': 'lang' };

class Exit extends Error { constructor(code, id, vars) { super(id); this.code = code; this.id = id; this.vars = vars; } }

function parse(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (VALUE[a] && argv[i + 1] !== undefined) o[VALUE[a]] = argv[++i];
    else throw new Exit(2, 'LEARN_USAGE');
  }
  if (o.lang && !LANGS.includes(o.lang)) throw new Exit(2, 'LEARN_USAGE');
  if (o.window !== undefined && !(/^\d+d$/.test(o.window) && Number.parseInt(o.window, 10) >= 14 && Number.parseInt(o.window, 10) <= 90)) throw new Exit(2, 'LEARN_USAGE');
  return o;
}

/** The ledger as safe-read lines: a malformed line or one over 2 KB is skipped and counted (A10), never fatal. */
function readLedger(ws) {
  let text = '';
  try { text = fs.readFileSync(wsPath(ws, 'ledger'), 'utf8'); } catch { return { lines: [], skipped: 0 }; }
  const lines = [];
  let skipped = 0;
  for (const raw of text.split('\n')) {
    if (!raw) continue;
    if (Buffer.byteLength(raw) > LINE_MAX) { skipped++; continue; }
    try { const j = JSON.parse(raw); if (j && typeof j === 'object' && !Array.isArray(j) && typeof j.t === 'string') lines.push(j); else skipped++; } catch { skipped++; }
  }
  return { lines, skipped };
}

function context(o, env) {
  const ws = findWorkspace(env);
  if (!ws) throw new Exit(2, 'NO_WORKSPACE');
  const now = nowMs(undefined, env);
  const eff = loadEffectiveConfig({ workspace: ws, env, now: new Date(now).toISOString() });
  if (!eff.ok) throw new Exit(3, 'EFFECTIVE_INVALID');
  const cat = loadCatalog({ env });
  if (!cat.ok) throw new Exit(3, cat.errors[0].id);
  const e = eff.effective;
  const L = e.policy.learning;
  const days = Number((o.window || L.window).replace('d', ''));
  const { lines, skipped } = readLedger(ws);
  const learned = readLearned(ws);
  if (learned.newer) throw new SchemaNewerError('learned.json');
  const floorOf = (kind, variant) => (kind ? staticFloorOf(kind, variant === 'silent', e) : null);
  return { ws, now, e, L, days, catalog: cat.catalog, lines, skipped, learned, floorOf };
}

const gateOf = (file) => (file && typeof file.gate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(file.gate) ? file.gate : null);
const stored = (file) => (file ? file.floors : []);
const fileOf = (file, floors) => ({ schema: LEARNED_SCHEMA, ...(gateOf(file) ? { gate: gateOf(file) } : {}), floors });
const counts = (floors) => ({ waiting: floors.filter((f) => f.status === 'proposed').length, active: floors.filter((f) => f.status === 'active').length });
const warnings = (c) => [
  ...(c.learned.warning ? [{ id: c.learned.warning, ...learnMessage(c.learned.warning) }] : []),
  { id: 'LEDGER_BLIND_SPOT', ...learnMessage('LEDGER_BLIND_SPOT') },
];

function analysis(c) {
  const r = proposeFloors({ lines: c.lines, catalog: c.catalog, now: c.now, floorOf: c.floorOf, windowDays: c.days });
  const floors = reconcileFloors(stored(c.learned.file), { catalog: c.catalog, now: c.now, lines: c.lines });
  return { ...r, stored: floors };
}

function render(c, a, lang) {
  const out = [`learning: ${c.L.enabled ? 'on' : 'off'}, window ${c.days}d, apply ${c.L.apply}, gate ${gateOf(c.learned.file) || 'not recorded'}`];
  out.push(`ledger: ${c.lines.length} lines, ${c.skipped} skipped, ${a.orphans} orphan outcomes, ${a.excluded} excluded (blocked or rate-limited)`);
  for (const x of a.cells) {
    const t = x.verdict === 'insufficient sample' ? learnMessage('INSUFFICIENT', { n: x.n })[`message_${lang}`] : `${Math.round(x.rate * 100)}% failed (${x.failed}/${x.n}, ${x.days} days)`;
    out.push(`cell ${x.kind} ${x.variant} ${x.familyKey} ${x.class}: ${t} -> ${x.verdict}`);
  }
  for (const f of a.stored) out.push(`floor ${f.id} ${f.kind} ${f.fromClass} -> ${f.toClass}: ${f.status}${f.lapse ? ` (${f.lapse})` : ''}`);
  for (const s of a.skipped) out.push(`${s.code}: ${s.kind}`);
  const n = counts(a.stored);
  out.push(learnMessage('WAITING', n)[`message_${lang}`]);
  out.push(learnMessage('LEDGER_BLIND_SPOT')[`message_${lang}`]);
  return out;
}

function statusCmd(o, env, lang) {
  const c = context(o, env);
  const a = analysis(c);
  const data = {
    enabled: c.L.enabled, window: `${c.days}d`, apply: c.L.apply, gate: gateOf(c.learned.file), ledger: { lines: c.lines.length, skipped: c.skipped, orphans: a.orphans, excluded: a.excluded },
    cells: a.cells, floors: a.stored, skipped: a.skipped, counts: counts(a.stored),
  };
  return { data, lines: render(c, a, lang), warnings: warnings(c) };
}

function proposeCmd(o, env, lang) {
  const c = context(o, env);
  const a = analysis(c);
  const iso = new Date(c.now).toISOString();
  const lines = [];
  let floors = a.stored;
  if (c.L.enabled) {
    try { requireLayout1(wsPath(c.ws, 'layout')); } catch (x) { throw new Exit(x.code === 3 ? 3 : 8, x.code === 3 ? 'LAYOUT_NEWER' : 'LAYOUT_OLD'); }
    const gate = !!gateOf(c.learned.file);
    const keep = floors.filter((f) => f.status === 'active' || f.status === 'lapsed');
    const next = [];
    for (const p of a.floors) {
      const old = keep.find((f) => f.id === p.id && f.status === 'active');
      if (old) { next.push({ ...old, counts: p.counts, confirmedAt: iso }); continue; }
      const f = (c.L.apply === 'apply-notify' && gate) ? { ...p, status: 'active', confirmedAt: iso } : p;
      if (f.status === 'active') lines.push(learnMessage('ACTIVATED', { kind: f.kind, from: f.fromClass, to: f.toClass, id: f.id })[`message_${lang}`]);
      next.push(f);
    }
    const ids = new Set(next.map((f) => f.id));
    floors = [...next, ...keep.filter((f) => !ids.has(f.id))].sort((x, y) => (x.id < y.id ? -1 : 1));
    writeLearned(c.ws, fileOf(c.learned.file, floors));
  }
  const rendered = render(c, { ...a, stored: floors }, lang);
  const data = { enabled: c.L.enabled, written: c.L.enabled, proposed: a.floors.length, cells: a.cells, floors, skipped: a.skipped, excluded: a.excluded, orphans: a.orphans };
  return { data, lines: [...(c.L.enabled ? [] : [learnMessage('LEARN_OFF')[`message_${lang}`]]), ...lines, ...rendered], warnings: warnings(c) };
}

function applyCmd(o, env, lang) {
  if (!o.id) throw new Exit(2, 'LEARN_USAGE');
  const c = context(o, env);
  if (!gateOf(c.learned.file)) throw new Exit(3, 'LEARN_GATE'); // 030 §3.5.1: refused and nothing written until the §8 gate is recorded
  if (!o.quote || !String(o.quote).trim()) throw new Exit(2, 'QUOTE_REQUIRED');
  try { requireLayout1(wsPath(c.ws, 'layout')); } catch (x) { throw new Exit(x.code === 3 ? 3 : 8, x.code === 3 ? 'LAYOUT_NEWER' : 'LAYOUT_OLD'); }
  const floors = reconcileFloors(stored(c.learned.file), { catalog: c.catalog, now: c.now });
  const f = floors.find((x) => x.id === o.id && x.status === 'proposed');
  if (!f) throw new Exit(2, 'LEARN_UNKNOWN_FLOOR');
  const act = { ...f, status: 'active', confirmedAt: new Date(c.now).toISOString() }; // the quote is never stored (numbers and ids only)
  writeLearned(c.ws, fileOf(c.learned.file, floors.map((x) => (x.id === f.id ? act : x))));
  return { data: { id: f.id, status: 'active' }, lines: [learnMessage('ACTIVATED', { kind: f.kind, from: f.fromClass, to: f.toClass, id: f.id })[`message_${lang}`]], warnings: [] };
}

function forgetCmd(o, env) {
  const c = context(o, env);
  const floors = stored(c.learned.file);
  if (o.id && !floors.some((f) => f.id === o.id)) throw new Exit(2, 'LEARN_UNKNOWN_FLOOR');
  if (c.learned.file || c.learned.warning) {
    try { requireLayout1(wsPath(c.ws, 'layout')); } catch (x) { throw new Exit(x.code === 3 ? 3 : 8, x.code === 3 ? 'LAYOUT_NEWER' : 'LAYOUT_OLD'); }
    const next = o.id ? floors.map((f) => (f.id === o.id ? { ...f, status: 'lapsed', lapse: 'FORGOTTEN' } : f)) : [];
    writeLearned(c.ws, fileOf(c.learned.file, next)); // the ledger itself is never touched
  }
  return { data: { forgotten: o.id || 'all' }, lines: [`forgotten ${o.id || 'all'}`], warnings: [] };
}

function cortexCmd(o, env, lang) {
  const c = context(o, env);
  const r = cortexReport({ lines: c.lines, now: c.now, preset: c.e.policy.preset, catalog: c.catalog });
  const b = r.band;
  const lines = [`windows: ${r.windows.length} (14 days, step 7), qualifying ${b.counts.windows}, weeks ${b.counts.weeks}, events ${b.counts.events}`];
  if (b.status === 'insufficient sample') lines.push(`band: insufficient sample (${b.counts.events} events)`);
  else for (const d of b.diff) lines.push(`${d.item}: ${JSON.stringify(d.from)} -> ${JSON.stringify(d.to)}`);
  lines.push(`consults ${r.direction.verdict} (with ${r.direction.withConsult.n}, without ${r.direction.without.n})`);
  if (b.noIncrease) lines.push('no band increase proposed');
  lines.push(learnMessage('LEDGER_BLIND_SPOT')[`message_${lang}`]);
  return { data: r, lines, warnings: warnings(c) };
}

/** `cli(argv, { log, err, env })`; exits follow 012 §2.2: 2 usage, 3 validation (LEARN_GATE), 8 layout. */
export function cli(argv, { log = console.log, err = console.error, env = process.env } = {}) {
  let o = {};
  const [sub, ...rest] = argv;
  const command = `learn ${sub || ''}`.trim();
  try {
    o = parse(rest);
    const lang = o.lang || envLang(env);
    const fn = { status: statusCmd, propose: proposeCmd, apply: applyCmd, forget: forgetCmd, cortex: cortexCmd }[sub];
    if (!fn) throw new Exit(2, 'LEARN_USAGE');
    const r = fn(o, env, lang);
    if (o.json) log(JSON.stringify({ ok: true, command, schemaVersion: 1, data: r.data, warnings: r.warnings, errors: [], needsApproval: null }, null, 2));
    else for (const l of r.lines) log(l);
    return 0;
  } catch (x) {
    if (x instanceof SchemaNewerError) { if (o.json) log(JSON.stringify({ ok: false, command, schemaVersion: 1, data: null, warnings: [], errors: [{ id: x.id, ...x.messages() }], needsApproval: null }, null, 2)); else err(`${x.id}: ${x.text(o.lang || envLang(env))}`); return x.code; }
    if (!(x instanceof Exit)) throw x;
    const lang = o.lang || envLang(env);
    const e = { id: x.id, ...(x.id === 'LEARN_USAGE' ? { message_en: USAGE, message_pt: USAGE, message_es: USAGE } : learnMessage(x.id, x.vars)) };
    if (o.json) log(JSON.stringify({ ok: false, command, schemaVersion: 1, data: null, warnings: [], errors: [e], needsApproval: null }, null, 2));
    else err(x.id === 'LEARN_USAGE' ? USAGE : `${x.id}: ${e[`message_${lang}`]}`);
    return x.code;
  }
}
