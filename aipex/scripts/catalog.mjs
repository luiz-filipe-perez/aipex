// `aipex catalog show|validate [--json] [--lang en|pt]` (Spec 010 §3.2, §3.4). Read-only. `validate` exits 3
// on an error (Spec 012 §2.2), 0 with warnings only. The catalog is the shipped data merged with the person's edits.
import { lang as envLang } from './lib/common-i18n.mjs';
import { loadCatalog, validateCatalog } from './lib/catalog.mjs';
import { costKeys } from './lib/limits-core.mjs';
import { nowMs } from './lib/config-core.mjs';

const USAGE = 'usage: aipex catalog show|validate [--json] [--lang en|pt]';
const TEXT = {
  CAT_JSON: ['The user catalog file is not valid JSON.', 'O arquivo de catálogo do usuário não é um JSON válido.'],
  CAT_SCHEMA: ['The catalog is not aipex/catalog/1.', 'O catálogo não é aipex/catalog/1.'],
  CAT_LAUNCH: ['A harness launch template is incomplete.', 'Um modelo de lançamento de assistente está incompleto.'],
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
const msg = (x) => ({ ...x, message_en: (TEXT[x.id] || [x.id])[0], message_pt: (TEXT[x.id] || [x.id, x.id])[1] });

export function cli(argv, { log = console.log, err = console.error, env = process.env } = {}) {
  const [sub, ...rest] = argv;
  const o = { json: false, lang: null };
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--json') o.json = true;
    else if (rest[i] === '--lang' && ['en', 'pt'].includes(rest[i + 1])) o.lang = rest[++i];
    else { err(USAGE); return 2; }
  }
  if (!['show', 'validate'].includes(sub)) { err(USAGE); return 2; }
  const lang = o.lang || envLang(env);
  const command = `catalog ${sub}`;
  const envelope = (ok, data, warnings, errors) => log(JSON.stringify({ ok, command, schemaVersion: 1, data, warnings, errors, needsApproval: null }, null, 2));
  const r = loadCatalog({ env });
  if (!r.ok) {
    const errors = r.errors.map(msg);
    if (o.json) envelope(false, null, [], errors); else for (const e of errors) err(`${e.id}: ${e[`message_${lang}`]}`);
    return 3;
  }
  const v = validateCatalog(r.catalog);
  const errors = v.errors.map(msg);
  const warnings = v.warnings.map(msg);
  if (sub === 'validate') {
    if (o.json) envelope(!errors.length, { hash: r.catalog.hash, rungs: r.catalog.rungs.length }, warnings, errors);
    else {
      for (const x of errors) err(`error ${x.id} ${x.at}: ${x[`message_${lang}`]}`);
      for (const x of warnings) log(`warn ${x.id} ${x.at}: ${x[`message_${lang}`]}`);
      if (!errors.length) log(lang === 'pt' ? 'Catálogo válido.' : 'Catalog valid.');
    }
    return errors.length ? 3 : 0;
  }
  if (o.json) { envelope(!errors.length, r.catalog, warnings, errors); return errors.length ? 3 : 0; }
  const date = new Date(nowMs(undefined, env)).toISOString().slice(0, 10);
  const { keys, by } = costKeys(r.catalog.rungs.filter((x) => x.class), date);
  log(`${r.catalog.hash}  (${lang === 'pt' ? 'custo por' : 'cost by'} ${by}, ${date})`);
  for (const x of r.catalog.rungs) {
    const k = keys.get(x.id);
    log([x.id, x.harness, x.class ?? '-', x.model ?? '(null)', k === undefined || k === Infinity ? '-' : String(k), x.retired ? 'retired' : ''].join('\t').trimEnd());
  }
  return errors.length ? 3 : 0;
}
