// Spec 010 §3.4 catalog and §4.1 plan facts, delivered by the Spec 012 library as frozen inputs.
// The shipped data lives in `scripts/data/`; the person's edits in the user catalog and plans files (Spec 015 §3.2)
// win per harness and per rung id. Reading only; validation is pure.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { userPath, userDisplay } from './paths.mjs';

export const CATALOG_SCHEMA = 'aipex/catalog/1';
const SHIPPED = fileURLToPath(new URL('../data/catalog.json', import.meta.url));
const SHIPPED_PLANS = fileURLToPath(new URL('../data/plans.json', import.meta.url));
const CLASSES = ['fast', 'standard', 'reasoning', 'frontier'];
const HOWS = ['arg', 'suffix', 'frontmatter', 'none'];
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; };
const readJson = (file) => {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { missing: true }; }
  try { return { json: JSON.parse(text) }; } catch { return { bad: true }; }
};

export const shippedCatalog = () => JSON.parse(fs.readFileSync(SHIPPED, 'utf8'));
export const shippedPlans = () => JSON.parse(fs.readFileSync(SHIPPED_PLANS, 'utf8'));

/** Shipped catalog merged with the user catalog file: harnesses by key, rungs by id; the user's entry wins. */
export function mergeCatalog(base, user) {
  if (!isObj(user)) return base;
  const rungs = new Map((base.rungs || []).map((r) => [r.id, r]));
  for (const r of Array.isArray(user.rungs) ? user.rungs : []) if (isObj(r)) rungs.set(r.id, r);
  return {
    ...base, ...user, schema: user.schema ?? base.schema,
    harnesses: { ...(base.harnesses || {}), ...(isObj(user.harnesses) ? user.harnesses : {}) },
    rungs: [...rungs.values()],
  };
}

/**
 * `{ ok, catalog, errors }`: the frozen merged catalog with `hash` (sha256 of its canonical JSON), or the
 * read error `CAT_JSON` for an unreadable user file. Never writes.
 */
export function loadCatalog({ env = process.env } = {}) {
  const u = readJson(userPath(env, 'catalog'));
  if (u.bad || (u.json !== undefined && !isObj(u.json))) return { ok: false, catalog: null, errors: [{ id: 'CAT_JSON', at: userDisplay('catalog') }] };
  const merged = mergeCatalog(shippedCatalog(), u.json);
  merged.hash = `sha256:${crypto.createHash('sha256').update(canonical(merged)).digest('hex')}`;
  return { ok: true, catalog: deepFreeze(merged), errors: [] };
}

/** Shipped plan facts merged with the user plans file per harness (the user's harness entry wins). */
export function mergePlans(user) {
  const base = shippedPlans();
  return { ...base, harnesses: { ...base.harnesses, ...(isObj(user) && isObj(user.harnesses) ? user.harnesses : {}) } };
}

const overlap = (a, b) => a.from < (b.until ?? '9999') && b.from < (a.until ?? '9999');

/** 010 §3.4 `aipex catalog validate`: `{ errors, warnings }`, each `{ id, at }`. Pure. */
export function validateCatalog(cat) {
  const errors = [];
  const warnings = [];
  const e = (id, at) => errors.push({ id, at });
  const w = (id, at) => warnings.push({ id, at });
  if (!isObj(cat)) return { errors: [{ id: 'CAT_SCHEMA', at: '$' }], warnings };
  if (cat.schema !== CATALOG_SCHEMA) e('CAT_SCHEMA', 'schema');
  const hs = isObj(cat.harnesses) ? cat.harnesses : {};
  for (const [h, d] of Object.entries(hs)) {
    const L = isObj(d) && d.launch;
    const ok = isObj(L) && Array.isArray(L.command) && L.command.length && Array.isArray(L.model)
      && isObj(L.effort) && HOWS.includes(L.effort.how)
      && (L.effort.how !== 'arg' || Array.isArray(L.effort.arg)) && (L.effort.how !== 'suffix' || typeof L.effort.format === 'string');
    if (!ok) e('CAT_LAUNCH', `harnesses.${h}.launch`);
    const li = isObj(d) ? d.listing : undefined;
    if (li !== undefined && !(isObj(li) && Array.isArray(li.command) && li.command.length && ['lines', 'json'].includes(li.format))) e('CAT_LISTING', `harnesses.${h}.listing`);
  }
  const ids = new Set();
  (Array.isArray(cat.rungs) ? cat.rungs : []).forEach((r, i) => {
    const at = `rungs[${i}]${isObj(r) && r.id ? ` ${r.id}` : ''}`;
    if (!isObj(r) || typeof r.id !== 'string' || !r.id) return e('CAT_RUNG', at);
    if (ids.has(r.id)) e('CAT_DUP_ID', at);
    ids.add(r.id);
    if (!isObj(hs[r.harness]) || !isObj(hs[r.harness].launch)) e('CAT_HARNESS_UNKNOWN', at);
    const price = Array.isArray(r.price) ? r.price : [];
    if (!price.length && typeof r.costIndex !== 'number' && r.class) e('CAT_NO_COST', at);
    for (let a = 0; a < price.length; a++) for (let b = a + 1; b < price.length; b++) {
      if (overlap(price[a], price[b])) { e('CAT_PRICE_OVERLAP', at); a = price.length; break; }
    }
    if (!Array.isArray(r.efforts) || !r.efforts.length) e('CAT_EFFORTS_EMPTY', at);
    if (r.model === null || r.model === undefined) w('CAT_MODEL_NULL', at);
    if (r.class === null || r.class === undefined) w('CAT_CLASS_NULL', at);
    else if (!CLASSES.includes(r.class)) e('CAT_CLASS', at);
  });
  return { errors, warnings };
}
