// Spec 012 §6.3: `aipex catalog refresh` computes a change set from the installed CLIs' model listings; pure except
// `defaultReader` (the one place a CLI is spawned, injectable). Refresh never changes policy and never writes a catalog.
import { spawnSync } from 'node:child_process';
import { commandFor } from './win-cmd.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { priceAt, priceInversions } from './limits-core.mjs';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const samePrice = (a, b) => a.in === b.in && a.out === b.out && a.unit === b.unit;
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

function onPath(bin, env) {
  if (path.isAbsolute(bin)) { try { return fs.statSync(bin).isFile(); } catch { return false; } }
  const exts = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];
  return (env.PATH || '').split(path.delimiter).filter(Boolean).some((d) => exts.some((x) => { try { return fs.statSync(path.join(d, bin + x)).isFile(); } catch { return false; } }));
}

/** Normalizes one listed entry to `{ model, efforts?, price? }`, or null. */
function entry(x) {
  if (typeof x === 'string') return x.trim() ? { model: x.trim() } : null;
  if (!isObj(x) || typeof x.model !== 'string' || !x.model.trim()) return null;
  const p = x.price;
  return {
    model: x.model.trim(),
    ...(Array.isArray(x.efforts) && x.efforts.length && x.efforts.every((e) => typeof e === 'string') ? { efforts: x.efforts } : {}),
    ...(isObj(p) && Number.isFinite(p.in) && Number.isFinite(p.out) && typeof p.unit === 'string' ? { price: { in: p.in, out: p.out, unit: p.unit } } : {}),
  };
}

/**
 * The real reader: `(harness, listing, env) -> { status: 'ok', models } | { status: 'not-installed' | 'no-listing' | 'failed' }`.
 * Runs only a declared listing whose binary is on PATH (argv, timeout; no shell except for a Windows `.cmd` shim). Tests inject their own reader.
 */
export function defaultReader(harness, listing, env = process.env) {
  if (!listing) return { status: 'no-listing' };
  if (!onPath(listing.command[0], env)) return { status: 'not-installed' };
  const c = commandFor(listing.command[0], listing.command.slice(1), env);
  const r = spawnSync(c.file, c.args, { encoding: 'utf8', timeout: 15000, env, shell: c.shell, windowsHide: true });
  if (r.error || r.status !== 0) return { status: r.error && r.error.code === 'ENOENT' ? 'not-installed' : 'failed' };
  try {
    const raw = listing.format === 'json' ? JSON.parse(r.stdout) : r.stdout.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    const models = (Array.isArray(raw) ? raw : []).map(entry);
    return models.length && models.every(Boolean) ? { status: 'ok', models } : { status: 'failed' };
  } catch { return { status: 'failed' }; }
}

/** Keys of `policy` whose value is one of `needles` (a rung id or model alias): the impact of retiring it. */
export function refsIn(obj, needles, prefix = '') {
  if (typeof obj === 'string') return needles.includes(obj) ? [prefix] : [];
  if (!obj || typeof obj !== 'object') return [];
  return Object.entries(obj).flatMap(([k, v]) => refsIn(v, needles, prefix ? `${prefix}.${k}` : k));
}

const blend = (r) => (3 * r.in + r.out) / 4;
/** Pairs of live rungs of one class whose price order at `date` differs between `a` and `b` (catalogs). */
function flips(a, b, date) {
  const out = [];
  const live = a.filter((r) => r.class && !r.retired && Array.isArray(r.price));
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const [x, y] = [live[i], live[j]];
    if (x.class !== y.class) continue;
    const order = (set) => {
      const [p, q] = [x, y].map((r) => priceAt(set.find((s) => s.id === r.id) || r, date));
      return p && q && p.unit === q.unit ? Math.sign(blend(p) - blend(q)) : 0;
    };
    const [was, now] = [order(a), order(b)];
    if (was !== 0 && now !== 0 && was !== now) out.push({ a: x.id, b: y.id, class: x.class, date });
  }
  return out;
}
const inversionKey = (x) => `${x.a}|${x.b}|${x.date}`;

/**
 * `computeRefresh({ catalog, read, today, policy, env })` -> `{ harnesses, changes, warnings }`.
 * Each change is `{ kind, harness, rung, ..., proposed }`; `proposed` is the full user-catalog rung entry `apply` writes.
 */
export function computeRefresh({ catalog, read = defaultReader, today, policy = {}, env = process.env }) {
  const harnesses = [];
  const changes = [];
  const proposedRungs = new Map();
  const taken = new Set(catalog.rungs.map((r) => r.id)); // a new rung never reuses an id
  for (const h of Object.keys(catalog.harnesses || {}).sort()) {
    const listing = catalog.harnesses[h].listing;
    const res = read(h, listing, env);
    harnesses.push({ harness: h, status: res.status });
    if (res.status !== 'ok') continue;
    const listed = new Map(res.models.map((m) => [m.model, m]));
    const rungs = catalog.rungs.filter((r) => r.harness === h);
    for (const r of rungs) {
      if (r.model === null || r.model === undefined || r.retired) continue;
      const l = listed.get(r.model);
      if (!l) {
        const proposed = { ...r, retired: true };
        changes.push({ kind: 'removed-model', harness: h, rung: r.id, model: r.model, impact: refsIn(policy, [r.id, r.model]), proposed });
        continue;
      }
      let next = r;
      if (l.efforts && !sameList(l.efforts, r.efforts || [])) {
        next = { ...next, efforts: l.efforts };
        changes.push({ kind: 'efforts-changed', harness: h, rung: r.id, old: r.efforts || [], new: l.efforts, proposed: next });
      }
      const old = priceAt(r, today);
      if (l.price && !(old && samePrice(old, l.price))) {
        const rows = (r.price || []).map((p) => (!p.until && p.from < today ? { ...p, until: today } : p)).filter((p) => !(!p.until && p.from >= today));
        next = { ...next, price: [...rows, { from: today, ...l.price, source: 'cli listing', checkedAt: today }] };
        changes.push({ kind: 'price-changed', harness: h, rung: r.id, old: old ? { in: old.in, out: old.out, unit: old.unit } : null, new: l.price, proposed: next });
      }
      if (next !== r) proposedRungs.set(r.id, next);
    }
    const known = new Set(rungs.map((r) => r.model).filter((m) => typeof m === 'string'));
    for (const m of res.models) {
      if (known.has(m.model)) continue;
      let id = `${h}-${slug(m.model)}`;
      for (let n = 2, base = id; taken.has(id); n++) id = `${base}-${n}`;
      taken.add(id);
      const proposed = {
        id, harness: h, model: m.model, class: null, gate: 'human', efforts: m.efforts || ['medium'],
        ...(m.price ? { price: [{ from: today, ...m.price, source: 'cli listing', checkedAt: today }] } : {}),
      };
      changes.push({ kind: 'new-model', harness: h, rung: id, model: m.model, class: null, gate: 'human', price: m.price || null, efforts: proposed.efforts, raisesSpend: true, proposed });
    }
  }
  // inversions the proposed prices would create (shown, never switched)
  const after = catalog.rungs.map((r) => proposedRungs.get(r.id) || r);
  const before = new Set(priceInversions(catalog.rungs, today).map(inversionKey));
  const warnings = [
    ...flips(catalog.rungs, after, today).map((x) => ({ id: 'PRICE_INVERSION', ...x })),
    ...priceInversions(after, today).filter((x) => !before.has(inversionKey(x))).map((x) => ({ id: 'PRICE_INVERSION_AHEAD', ...x })),
  ];
  changes.forEach((c, i) => { c.n = i + 1; });
  return { harnesses, changes, warnings };
}

/** The user catalog after `applied` changes: their `proposed` rungs replace or join the user's rungs by id. */
export function applyToUserCatalog(userObj, applied) {
  const rungs = new Map((Array.isArray(userObj.rungs) ? userObj.rungs : []).map((r) => [r.id, r]));
  for (const c of applied) rungs.set(c.proposed.id, c.proposed);
  return { ...userObj, rungs: [...rungs.values()] };
}
