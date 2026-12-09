// `aipex catalog show|validate [--json] [--lang en|es|pt]` (Spec 010 §3.2, §3.4). Read-only. `validate` exits 3
// on an error (Spec 012 §2.2), 0 with warnings only. The catalog is the shipped data merged with the person's edits.
import { lang as envLang, NO_TERMINAL_EN, NO_TERMINAL_PT, APPROVAL_STORE_EN, APPROVAL_STORE_PT, NO_TERMINAL_ES, APPROVAL_STORE_ES, pick } from './lib/common-i18n.mjs';
import { LANGS, L as LX } from './lib/common-i18n.mjs';
import { loadCatalog, validateCatalog } from './lib/catalog.mjs';
import { costKeys } from './lib/limits-core.mjs';
import { nowMs, loadEffectiveConfig } from './lib/config-core.mjs';
import { findWorkspace } from './lib/common-workspace.mjs';
import { computeRefresh, defaultReader, applyToUserCatalog } from './lib/catalog-refresh.mjs';
import { readUserFiles, applyChange, CONFIG_BUSY_TEXT } from './lib/config-write.mjs';
import { mergeCatalog, shippedCatalog } from './lib/catalog.mjs';
import { issueApproval, checkApproval, consumeApproval } from './lib/approvals.mjs';
import { userPath, userDir } from './lib/paths.mjs';
import { writeGuarded } from './lib/safe-fs.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';

const USAGE = 'usage: aipex catalog show|validate [--json] [--lang en|es|pt] | refresh [--review] [--json] | apply <review-id> [--only n,n] [--dry-run] [--json]';
const TEXT = {
  CAT_JSON: ['The user catalog file is not valid JSON.', 'O arquivo de catálogo do usuário não é um JSON válido.'],
  CAT_SCHEMA: ['The catalog is not aipex/catalog/1.', 'O catálogo não é aipex/catalog/1.'],
  CAT_LAUNCH: ['A harness launch template is incomplete.', 'Um modelo de lançamento de assistente está incompleto.'],
  CAT_LISTING: ['A harness listing needs a command and format lines or json.', 'A listagem de um assistente precisa de comando e formato lines ou json.'],
  CAT_RUNG: ['A rung has no id.', 'Um degrau não tem id.'],
  CAT_DUP_ID: ['Two rungs share one id.', 'Dois degraus têm o mesmo id.'],
  CAT_HARNESS_UNKNOWN: ['A rung names a harness with no launch.', 'Um degrau cita um assistente sem lançamento.'],
  CAT_NO_COST: ['A rung has neither a price row nor costIndex.', 'Um degrau não tem preço nem costIndex.'],
  CAT_PRICE_OVERLAP: ['Two price rows are valid on one date.', 'Duas linhas de preço valem na mesma data.'],
  CAT_EFFORTS_EMPTY: ['A rung lists no effort.', 'Um degrau não lista esforço.'],
  CAT_CLASS: ['A rung has an unknown class.', 'Um degrau tem classe desconhecida.'],
  CAT_MODEL_NULL: ['A rung has no model: a route that needs it exits 13.', 'Um degrau não tem modelo: uma rota que precise dele sai com 13.'],
  CAT_CLASS_NULL: ['A rung has no class yet and is never a candidate.', 'Um degrau ainda não tem classe e nunca é candidato.'],
};
Object.assign(TEXT, {
  REVIEW_NOT_FOUND: ['No such catalog review.', 'Revisão de catálogo não encontrada.'],
  REVIEW_ALTERED: ['The review file was changed after refresh --review made it; run refresh --review again.', 'O arquivo da revisão foi alterado depois do refresh --review; rode refresh --review de novo.'],
  REVIEW_STALE: ['The catalog changed since this review was made; run refresh --review again.', 'O catálogo mudou desde esta revisão; rode refresh --review de novo.'],
  APPROVAL_REQUIRED: ['A new model needs a human approval token: run apply --dry-run, then set AIPEX_HUMAN_APPROVAL.', 'Um modelo novo precisa de token de aprovação humana: rode apply --dry-run e defina AIPEX_HUMAN_APPROVAL.'],
  APPROVAL_INVALID: ['The approval token is not valid for this review.', 'O token de aprovação não vale para esta revisão.'],
  NO_TERMINAL: [NO_TERMINAL_EN, NO_TERMINAL_PT],
  APPROVAL_STORE: [APPROVAL_STORE_EN, APPROVAL_STORE_PT],
  CONFIG_BUSY: CONFIG_BUSY_TEXT,
  CONFIG_CONCURRENT: ['A config file changed while applying; retry.', 'Um arquivo de config mudou durante a aplicação; tente de novo.'],
  CONFIG_INVALID: ['The configuration did not validate after the change; it was rolled back.', 'A configuração não validou depois da mudança; foi desfeita.'],
  ONLY_UNKNOWN: ['--only names a change that is not in the review.', '--only cita uma mudança que não está na revisão.'],
});
const HSTATUS = { 'not-installed': ['CLI not installed', 'CLI não instalado'], 'no-listing': ['no listing declared', 'sem listagem declarada'], failed: ['listing failed', 'listagem falhou'], ok: ['listed', 'listado'] };
const KIND = { 'new-model': ['new model', 'modelo novo'], 'removed-model': ['removed model (retired)', 'modelo removido (aposentado)'], 'price-changed': ['price', 'preço'], 'efforts-changed': ['efforts', 'esforços'] };
const TEXT_ES = {
  CAT_JSON: "El archivo de catálogo del usuario no es un JSON válido.",
  CAT_SCHEMA: "El catálogo no es aipex/catalog/1.",
  CAT_LAUNCH: "Una plantilla de lanzamiento de asistente está incompleta.",
  CAT_LISTING: "El listado de un asistente necesita comando y formato lines o json.",
  CAT_RUNG: "Un peldaño no tiene id.",
  CAT_DUP_ID: "Dos peldaños tienen el mismo id.",
  CAT_HARNESS_UNKNOWN: "Un peldaño cita un asistente sin lanzamiento.",
  CAT_NO_COST: "Un peldaño no tiene precio ni costIndex.",
  CAT_PRICE_OVERLAP: "Dos filas de precio valen en la misma fecha.",
  CAT_EFFORTS_EMPTY: "Un peldaño no lista esfuerzo.",
  CAT_CLASS: "Un peldaño tiene una clase desconocida.",
  CAT_MODEL_NULL: "Un peldaño no tiene modelo: una ruta que lo necesite sale con 13.",
  CAT_CLASS_NULL: "Un peldaño aún no tiene clase y nunca es candidato.",
  REVIEW_NOT_FOUND: "Revisión de catálogo no encontrada.",
  REVIEW_ALTERED: "El archivo de la revisión se alteró después de refresh --review; ejecuta refresh --review de nuevo.",
  REVIEW_STALE: "El catálogo cambió desde esta revisión; ejecuta refresh --review de nuevo.",
  APPROVAL_REQUIRED: "Un modelo nuevo necesita un token de aprobación humana: ejecuta apply --dry-run y define AIPEX_HUMAN_APPROVAL.",
  APPROVAL_INVALID: "El token de aprobación no vale para esta revisión.",
  CONFIG_CONCURRENT: "Un archivo de config cambió durante la aplicación; inténtalo de nuevo.",
  CONFIG_INVALID: "La configuración no validó después del cambio; se deshizo.",
  ONLY_UNKNOWN: "--only cita un cambio que no está en la revisión.",
  NO_TERMINAL: NO_TERMINAL_ES,
  APPROVAL_STORE: APPROVAL_STORE_ES,
};
for (const k of Object.keys(TEXT)) TEXT[k] = [TEXT[k][0], TEXT[k][1], TEXT_ES[k] ?? TEXT[k][2] ?? TEXT[k][0]];
const HSTATUS_ES = { 'not-installed': 'CLI no instalado', 'no-listing': 'sin listado declarado', failed: 'el listado falló', ok: 'listado' };
const KIND_ES = { 'new-model': 'modelo nuevo', 'removed-model': 'modelo eliminado (retirado)', 'price-changed': 'precio', 'efforts-changed': 'esfuerzos' };
for (const k of Object.keys(HSTATUS)) HSTATUS[k].push(HSTATUS_ES[k]);
for (const k of Object.keys(KIND)) KIND[k].push(KIND_ES[k]);
export const I18N_TABLES = { TEXT, HSTATUS, KIND };
const money = (p) => (p ? `${p.in}/${p.out} ${p.unit}` : '-');
function describe(c, i) {
  if (c.kind === 'new-model') return `${c.rung}: class null, gate human, efforts ${c.efforts.join(',')}, price ${money(c.price)}`;
  if (c.kind === 'removed-model') return `${c.rung} (${c.model}) -> retired${c.impact.length ? `; impact: ${c.impact.join(', ')}` : ''}`;
  if (c.kind === 'price-changed') return `${c.rung}: ${money(c.old)} -> ${money(c.new)}`;
  return `${c.rung}: ${c.old.join(',')} -> ${c.new.join(',')}`;
}
const REVIEW_ID = /^cr-\d{8}T\d{6}-[0-9a-f]{4}$/;
const hashChanges = (changes) => crypto.createHash('sha256').update(JSON.stringify(changes)).digest('hex');
const msg = (x) => ({ ...x, message_en: (TEXT[x.id] || [x.id])[0], message_pt: (TEXT[x.id] || [x.id, x.id])[1], message_es: (TEXT[x.id] || [x.id, x.id, x.id])[2] });

export function cli(argv, { log = console.log, err = console.error, env = process.env, read = defaultReader, terminal } = {}) {
  const [sub, ...rest] = argv;
  const o = { json: false, lang: null, review: false, dryRun: false, only: null, id: null };
  const refreshing = sub === 'refresh';
  const applying = sub === 'apply';
  const command = `catalog ${sub || ''}`.trim();
  const envelope = (ok, data, warnings, errors, needsApproval = null) => log(JSON.stringify({ ok, command, schemaVersion: 1, data, warnings, errors, needsApproval }, null, 2));
  const usageFail = () => {
    if (o.json || rest.includes('--json')) envelope(false, null, [], [{ id: 'USAGE', message_en: USAGE, message_pt: USAGE, message_es: USAGE }]);
    else err(USAGE);
    return 2;
  };
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--json') o.json = true;
    else if (rest[i] === '--lang' && LANGS.includes(rest[i + 1])) o.lang = rest[++i];
    else if (refreshing && rest[i] === '--review') o.review = true;
    else if (applying && rest[i] === '--dry-run') o.dryRun = true;
    else if (applying && rest[i] === '--only' && rest[i + 1] !== undefined) o.only = rest[++i].split(',').map(Number);
    else if (applying && o.id === null && !rest[i].startsWith('--')) o.id = rest[i];
    else return usageFail();
  }
  if (!['show', 'validate', 'refresh', 'apply'].includes(sub) || (applying && o.id === null) || (o.only && o.only.some((n) => !Number.isInteger(n)))) return usageFail();
  const lang = o.lang || envLang(env);
  const L = (en, pt, es) => LX(lang, en, pt, es);
  const fail = (code, id) => { const e = msg({ id, at: command }); if (o.json) envelope(false, null, [], [e]); else err(`${id}: ${e[`message_${lang}`]}`); return code; };
  const today = () => new Date(nowMs(undefined, env)).toISOString().slice(0, 10);

  function refresh(catalog) {
    const ws = findWorkspace(env);
    const eff = loadEffectiveConfig({ workspace: ws, env });
    const rf = computeRefresh({ catalog, read, today: today(), policy: eff.ok ? eff.effective.policy : {}, env });
    const data = { catalogHash: catalog.hash, harnesses: rf.harnesses, changes: rf.changes, reviewId: null };
    if (o.review) {
      const id = `cr-${new Date(nowMs(undefined, env)).toISOString().replace(/[-:]/g, '').slice(0, 15)}-${crypto.randomBytes(2).toString('hex')}`;
      writeGuarded(`${userPath(env, 'reviews')}/${id}.json`, JSON.stringify({ schema: 'aipex/catalog-review/1', id, catalogHash: catalog.hash, createdAt: new Date(nowMs(undefined, env)).toISOString(), changesHash: hashChanges(rf.changes), changes: rf.changes, warnings: rf.warnings }, null, 2) + '\n', [userDir(env)]);
      data.reviewId = id;
    }
    if (o.json) { envelope(true, data, rf.warnings, []); return 0; }
    for (const h of rf.harnesses) log(`${h.harness}: ${pick(HSTATUS[h.status], lang)}`);
    if (!rf.changes.length) log(L('No changes.', 'Sem mudanças.', 'Sin cambios.'));
    for (const c of rf.changes) log(`${c.n}. [${pick(KIND[c.kind], lang)}] ${describe(c)}`);
    for (const w of rf.warnings) log(`warn ${w.id} ${w.a} / ${w.b} (${w.class}) ${w.date}`);
    if (data.reviewId) log(L(`Review ${data.reviewId}. Apply with: aipex catalog apply ${data.reviewId}`, `Revisão ${data.reviewId}. Aplique com: aipex catalog apply ${data.reviewId}`, `Revisión ${data.reviewId}. Aplícala con: aipex catalog apply ${data.reviewId}`));
    return 0;
  }

  function apply(catalog) {
    if (!REVIEW_ID.test(o.id)) return fail(2, 'REVIEW_NOT_FOUND');
    let review;
    try { review = JSON.parse(fs.readFileSync(`${userPath(env, 'reviews')}/${o.id}.json`, 'utf8')); } catch { return fail(2, 'REVIEW_NOT_FOUND'); }
    if (review.schema !== 'aipex/catalog-review/1' || review.id !== o.id || !Array.isArray(review.changes)) return fail(2, 'REVIEW_NOT_FOUND');
    if (review.changesHash !== hashChanges(review.changes)) return fail(9, 'REVIEW_ALTERED');
    if (review.catalogHash !== catalog.hash) return fail(9, 'REVIEW_STALE');
    const picked = o.only ? o.only.map((n) => review.changes.find((c) => c.n === n)) : review.changes;
    if (picked.some((c) => !c)) return fail(2, 'ONLY_UNKNOWN');
    // approval is derived from what gets written (a rung not in the catalog, or a model/class/gate change), never from the `kind` label
    const gated = picked.filter((c) => { const cur = catalog.rungs.find((r) => r.id === c.proposed.id); return !cur || cur.model !== c.proposed.model || (cur.class ?? null) !== (c.proposed.class ?? null) || cur.gate !== c.proposed.gate; });
    const needs = gated.length > 0;
    const key = `${review.id}:${[...new Set(picked.map((c) => c.n))].sort((a, b) => a - b).join(',')}`; // the token covers this exact set
    const now = nowMs(undefined, env);
    const files = readUserFiles(env);
    const bind = `catalog:${files.catalog.hash}`;
    const approval = needs ? { id: review.id, changes: key.slice(review.id.length + 1), summary: gated.map((c) => c.rung).join(', '), raisesSpend: true, raisesPermissiveness: false } : null;
    const data = { reviewId: review.id, applied: picked.map((c) => ({ n: c.n, kind: c.kind, rung: c.rung })), written: false };
    if (o.dryRun) {
      if (needs) {
        const issued = issueApproval(key, { env, now, bind, ...(terminal ? { terminal } : {}) });
        if (!issued.ok) return fail(5, issued.id);
        data.tokenIssued = true;
      }
      if (o.json) envelope(true, data, [], [], approval); else { for (const c of picked) log(`${c.n}. ${describe(c)}`); if (needs) log(L('Approval token sent to the terminal.', 'Token de aprovação enviado ao terminal.', 'Token de aprobación enviado a la terminal.')); }
      return 0;
    }
    if (needs) {
      const bad = !env.AIPEX_HUMAN_APPROVAL ? 'APPROVAL_REQUIRED' : !checkApproval(key, env.AIPEX_HUMAN_APPROVAL, { env, now, bind }) ? 'APPROVAL_INVALID' : null;
      if (bad) { const e = msg({ id: bad, at: command }); if (o.json) envelope(false, null, [], [e], approval); else err(`${bad}: ${e[`message_${lang}`]}`); return 5; }
    }
    if (files.catalog.bad) return fail(3, 'CAT_JSON');
    const next = applyToUserCatalog(files.catalog.obj, picked);
    const v = validateCatalog(mergeCatalog(shippedCatalog(), { schema: 'aipex/catalog/1', ...next }));
    if (v.errors.length) { const es = v.errors.map(msg); if (o.json) envelope(false, null, [], es); else for (const e of es) err(`${e.id} ${e.at}: ${e[`message_${lang}`]}`); return 3; }
    const before = new Map((Array.isArray(files.catalog.obj.rungs) ? files.catalog.obj.rungs : []).map((x) => [x.id, x]));
    const changes = picked.map((c) => ({ file: 'catalog', key: `catalog.rungs.${c.proposed.id}`, from: before.get(c.proposed.id) ?? null, to: c.proposed, raises: gated.includes(c) }));
    const w = applyChange({ env, workspace: findWorkspace(env), files: { catalog: next }, before: { catalog: files.catalog.hash }, changes, via: 'catalog', why: `catalog refresh ${review.id}`, now });
    if (!w.ok) return fail(w.id === 'CONFIG_CONCURRENT' || w.id === 'CONFIG_BUSY' ? 9 : 3, w.id);
    if (needs) consumeApproval(key, env.AIPEX_HUMAN_APPROVAL, { env, now, bind });
    data.written = true; data.changeId = w.id;
    if (o.json) envelope(true, data, [], []); else log(L(`Applied ${picked.length} change(s), journal ${w.id}.`, `${picked.length} mudança(s) aplicada(s), diário ${w.id}.`, `${picked.length} cambio(s) aplicado(s), diario ${w.id}.`));
    return 0;
  }

  const r = loadCatalog({ env });
  if (!r.ok) {
    const errors = r.errors.map(msg);
    if (o.json) envelope(false, null, [], errors); else for (const e of errors) err(`${e.id}: ${e[`message_${lang}`]}`);
    return 3;
  }
  if (refreshing || applying) return (refreshing ? refresh : apply)(r.catalog);
  const v = validateCatalog(r.catalog);
  const errors = v.errors.map(msg);
  const warnings = v.warnings.map(msg);
  if (sub === 'validate') {
    if (o.json) envelope(!errors.length, { hash: r.catalog.hash, rungs: r.catalog.rungs.length }, warnings, errors);
    else {
      for (const x of errors) err(`error ${x.id} ${x.at}: ${x[`message_${lang}`]}`);
      for (const x of warnings) log(`warn ${x.id} ${x.at}: ${x[`message_${lang}`]}`);
      if (!errors.length) log(L('Catalog valid.', 'Catálogo válido.', 'Catálogo válido.'));
    }
    return errors.length ? 3 : 0;
  }
  if (o.json) { envelope(!errors.length, r.catalog, warnings, errors); return errors.length ? 3 : 0; }
  const date = new Date(nowMs(undefined, env)).toISOString().slice(0, 10);
  const { keys, by } = costKeys(r.catalog.rungs.filter((x) => x.class), date);
  log(`${r.catalog.hash}  (${L('cost by', 'custo por', 'costo por')} ${by}, ${date})`);
  for (const x of r.catalog.rungs) {
    const k = keys.get(x.id);
    log([x.id, x.harness, x.class ?? '-', x.model ?? '(null)', k === undefined || k === Infinity ? '-' : String(k), x.retired ? 'retired' : ''].join('\t').trimEnd());
  }
  return errors.length ? 3 : 0;
}
