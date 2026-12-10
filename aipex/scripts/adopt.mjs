#!/usr/bin/env node
// `aipex adopt` (spec 045): rename an aipe-* work folder to aipex-* without breaking paths or assistant history.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LANGS, lang as envLang } from './lib/common-i18n.mjs';
import { adoptText, adoptMessage } from './lib/adopt-i18n.mjs';
import { AdoptError, EXIT, buildPlan, applyPlan, undoPlan, applyUndo } from './lib/adopt-core.mjs';

function parseArgs(argv) {
  const o = { folder: null, to: null, dry: false, json: false, undo: null, lang: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => { const v = argv[i + 1]; if (v === undefined || v.startsWith('--')) return null; i++; return v; };
    if (a === '--dry-run') o.dry = true;
    else if (a === '--json') o.json = true;
    else if (a === '--to') { o.to = val(); if (o.to === null) return null; }
    else if (a === '--undo') { o.undo = val(); if (o.undo === null) return null; }
    else if (a === '--lang') { const v = val(); if (!LANGS.includes(v)) return null; o.lang = v; }
    else if (a.startsWith('--') || o.folder !== null) return null;
    else o.folder = a;
  }
  if (o.undo !== null ? (o.folder !== null || o.to !== null) : o.folder === null) return null;
  return o;
}

const yn = (b, l) => adoptText(b ? 'YES' : 'NO', l);

/** The dry-run text: every group, with the exact names. */
export function planLines(p, l) {
  const t = (id, v) => adoptText(id, l, v);
  const out = [t('H_DRY'), t('H_MOVE', { from: p.from, to: p.to, same: yn(p.sameFs, l) }), t('H_LINK', { from: p.from, to: p.to }), ''];
  const group = (head, rows) => { out.push(t(head)); if (rows.length) out.push(...rows); else out.push(t('NONE')); out.push(''); };
  group('H_WT', p.repos.flatMap((r) => r.all.map((w) => `  ${r.repo}: ${w}`)));
  group('H_LINKED', p.linked.map((r) => `  ${r.repo}: ${r.main}`));
  group('H_HIST', [...p.history.map((h) => `  ${h.projects}: ${h.from} -> ${h.to}`), ...p.historySkipped.map((h) => t('HIST_SKIP', { dir: h.projects, from: h.from }))]);
  if (p.historyUndecided && p.historyUndecided.length) group('H_UNDECIDED', p.historyUndecided.map((u) => t('HIST_UNDECIDED', { dir: u.projects, from: u.name })));
  group('H_CJSON', p.claudeJson.map((c) => `  ${c.file}: ${t('KEYS', { n: c.keys.length })}`));
  group('H_REFS', p.references.map((r) => `  ${r.file}: ${r.count}`));
  if (!p.processes.checked) out.push(t('H_PROC'), t('PROC_UNCHECKED'), '');
  else group('H_PROC', p.processes.list.map((x) => `  pid ${x.pid} ${x.cmd}`));
  if (p.refusals.length) { out.push(t('H_WOULD_REFUSE')); for (const r of p.refusals) out.push(`  ${t(r.id, r.vars)}`); }
  return out;
}

export function cli(argv, { log = console.log, err = console.error, env = process.env, hooks = {} } = {}) {
  const o = parseArgs(argv);
  const lang = (o && o.lang) || (argv.includes('--lang') && LANGS.includes(argv[argv.indexOf('--lang') + 1]) ? argv[argv.indexOf('--lang') + 1] : envLang(env));
  const json = argv.includes('--json');
  const emit = (ok, data, errors, warnings = []) => log(JSON.stringify({ ok, command: 'adopt', schemaVersion: 1, data, warnings, errors, needsApproval: null }, null, 2));
  const fail = (e) => {
    const id = e instanceof AdoptError ? e.id : 'ADOPT_ERROR';
    const vars = e instanceof AdoptError ? e.vars : {};
    const code = e instanceof AdoptError ? e.exit : 1;
    const ws = (e && e.warnings) || [];
    if (json) emit(false, e && e.record ? { record: e.file } : null, [{ id, ...(e instanceof AdoptError ? adoptMessage(id, vars) : { message_en: e.message, message_pt: e.message, message_es: e.message }) }], ws.map((w) => ({ id: w.id, ...adoptMessage(w.id, w.vars) })));
    else { for (const w of ws) err(adoptText(w.id, lang, w.vars)); err(e instanceof AdoptError ? adoptText(id, lang, vars) : e.message); }
    return code;
  };
  if (!o) return fail(new AdoptError('USAGE', EXIT.USAGE));
  try {
    if (o.undo !== null) {
      const up = undoPlan(o.undo, env);
      if (o.dry) {
        if (json) emit(true, { dryRun: true, record: up.file, steps: up.steps }, []);
        else { log(adoptText('H_DRY', lang)); log(adoptText('UNDO_PLAN', lang)); for (const s of up.steps) log(adoptText('UNDO_STEP', lang, { step: adoptText(`STEP_${s}`, lang) })); }
        return 0;
      }
      const r = applyUndo(o.undo, { env });
      if (json) emit(true, { record: r.file, steps: r.steps }, [], r.warnings.map((w) => ({ id: w.id, ...adoptMessage(w.id, w.vars) })));
      else { for (const w of r.warnings) log(adoptText(w.id, lang, w.vars)); log(adoptText('UNDO_DONE', lang, { from: r.record.from, to: r.record.to })); }
      return 0;
    }
    const plan = buildPlan({ folder: o.folder, to: o.to, env });
    if (o.dry) {
      if (json) emit(!plan.refusals.length, { dryRun: true, plan }, plan.refusals.map((r) => ({ id: r.id, ...adoptMessage(r.id, r.vars) })));
      else for (const line of planLines(plan, lang)) log(line);
      return plan.refusals.length ? EXIT.REFUSED : 0;
    }
    const r = applyPlan(plan, { env, hooks });
    if (json) emit(true, { record: r.file, from: r.record.from, to: r.record.to }, [], r.notes.map((w) => ({ id: w.id, ...adoptMessage(w.id, w.vars) })));
    else { log(adoptText('APPLIED', lang, { from: r.record.from, to: r.record.to, record: r.file })); for (const w of r.notes) log(adoptText(w.id, lang, w.vars)); }
    return 0;
  } catch (e) {
    if (e instanceof AdoptError && e.id === 'FAILED' ) { /* fallthrough to fail */ }
    return fail(e);
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = cli(process.argv.slice(2));
}
