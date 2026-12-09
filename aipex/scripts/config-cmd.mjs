// Spec 012 §2 to §5: `config set`, `explain`, `history`, `undo`, `profile`, `export` and `overrides`.
// Reads layers through config-core, writes through config-write and safe-fs. What raises spend or permissiveness is
// decided by comparing the effective configuration before and after (§4.3), never by what the caller says.
import { SchemaNewerError } from './lib/state-schema.mjs';
import fs from 'node:fs';
import { NO_TERMINAL_EN, NO_TERMINAL_PT, APPROVAL_STORE_EN, APPROVAL_STORE_PT, NO_TERMINAL_ES, APPROVAL_STORE_ES } from './lib/common-i18n.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import { userDir, userPath, wsPath, userDisplay, stateDir } from './lib/paths.mjs';
import { parseFile, renderFile, renderItem, effective, injection, MAX_ACTIVE } from './lib/adjust-core.mjs';
import { workspaceId, rootOf } from './lib/adjust-io.mjs';
import { truncateGuarded, writeGuarded, removeGuarded, removeTreeGuarded, restoreNoClobber, renameGuarded, readRegularIn, acquireLock } from './lib/safe-fs.mjs';
import { loadEffectiveConfig, pruneExpiredOverrides, nowMs, scopeOf, keySpec, directionOf, KEY_PATTERNS, GATE, BILLINGS } from './lib/config-core.mjs';
import { fileBody, applyChange, readUserFiles, acquireConfigLock, CONFIG_BUSY_TEXT } from './lib/config-write.mjs';
import { shippedCatalog, mergeCatalog, validateCatalog } from './lib/catalog.mjs';
import { issueApproval, checkApproval, consumeApproval } from './lib/approvals.mjs';
import { findWorkspace } from './lib/common-workspace.mjs';
import { lang as envLang, isLang, L } from './lib/common-i18n.mjs';
import { messages } from './lib/config-i18n.mjs';
import { makeReader, makeAsk } from './lib/onboard-ask.mjs';
import { KEY_DOCS } from './lib/config-keys.mjs';

export const COMMANDS = ['explain', 'history', 'undo', 'profile', 'export', 'overrides', 'reset', 'import', 'validate'];
const PROFILES = ['frugal', 'balanced', 'max-quality', 'custom'];
const LAYERS = ['default', 'user', 'workspace', 'session'];

// [exit code, en, pt]
const M = {
  USAGE: [2, 'Usage: aipex config set <key> <value> [--layer L] [--why "..."] [--expires 2h] [--dry-run] | aipex explain <key> | aipex history | aipex undo [id] | aipex profile list|use|diff|create | aipex export [--out f] | aipex overrides list|cancel <id>|extend <id> <duration> | aipex config get|unset <key> | aipex reset [--layer L] [--keys glob] | aipex import <file> | aipex validate | aipex config migrate', 'Uso: aipex config set <chave> <valor> [--layer L] [--why "..."] [--expires 2h] [--dry-run] | aipex explain <chave> | aipex history | aipex undo [id] | aipex profile list|use|diff|create | aipex export [--out f] | aipex overrides list|cancel <id>|extend <id> <duração> | aipex config get|unset <chave> | aipex reset [--layer L] [--keys glob] | aipex import <arquivo> | aipex validate | aipex config migrate'],
  UNKNOWN_KEY: [6, '`{key}` is not a setting.{hint}', '`{key}` não é uma configuração.{hint}'],
  UNKNOWN_PROFILE: [6, '`{key}` is not a profile.', '`{key}` não é um perfil.'],
  UNKNOWN_CHANGE: [6, 'There is no change `{key}` to undo.', 'Não há a mudança `{key}` para desfazer.'],
  UNKNOWN_OVERRIDE: [6, 'There is no active override `{key}`.', 'Não há a sobreposição ativa `{key}`.'],
  LAYER_NOT_ALLOWED: [7, '`{key}` cannot be written in this layer.', '`{key}` não pode ser gravada nesta camada.'],
  ACCOUNT_KEY: [7, '`{key}` is a fact about your account: it is answered by you with `aipex account add`, never set here.', '`{key}` é um fato da sua conta: quem responde é você, com `aipex account add`, nunca por aqui.'],
  PAUSE_KEY: [7, 'Only `aipex pause` and `aipex resume` change `{key}`.', 'Só `aipex pause` e `aipex resume` mudam `{key}`.'],
  EXEC_KEY: [7, '`{key}` runs a command: edit your user config.json by hand.', '`{key}` executa um comando: edite à mão o seu config.json de usuário.'],
  SECRET_IN_CONFIG: [3, 'The value of `{key}` looks like a secret, so it is refused.', 'O valor de `{key}` parece um segredo, então é recusado.'],
  FILE_UNREADABLE: [3, '`{key}` is not readable JSON; fix or delete it.', '`{key}` não é um JSON legível; corrija ou apague.'],
  OTHER_WORKSPACE: [3, '`{key}` belongs to another workspace: run this inside it (or with --workspace).', '`{key}` é de outro workspace: rode dentro dele (ou com --workspace).'],
  NO_STATE_DIR: [3, 'No AIPe workspace here for the workspace layer.', 'Não há workspace do AIPe aqui para a camada workspace.'],
  CONFIG_INVALID: [3, 'The configuration would not load with this change, so it is refused.', 'A configuração não carregaria com essa mudança, então é recusada.'],
  CONFIG_BUSY: [9, ...CONFIG_BUSY_TEXT],
  CONFIG_CONCURRENT: [9, 'A file changed while this ran; run it again.', 'Um arquivo mudou durante a execução; rode de novo.'],
  RESET_BUSY: [9, 'Another aipex process is writing the configuration right now. Nothing was removed. An approval token you used is spent: run with --dry-run again to get a new one, then repeat.', 'Outro processo do aipex está gravando a configuração agora. Nada foi removido. Um token de aprovação usado já foi gasto: rode com --dry-run de novo para pegar outro e repita.'],
  RESET_CONCURRENT: [9, 'A file changed while this ran (CONFIG_CONCURRENT). Nothing was removed. An approval token you used is spent: run with --dry-run again to get a new one, then repeat.', 'Um arquivo mudou durante a execução (CONFIG_CONCURRENT). Nada foi removido. Um token de aprovação usado já foi gasto: rode com --dry-run de novo para pegar outro e repita.'],
  RESET_MOVE_FAILED: [9, 'The system refused to move the files ({key}). Nothing was removed. An approval token you used is spent: run with --dry-run again to get a new one, then repeat.', 'O sistema recusou mover os arquivos ({key}). Nada foi removido. Um token de aprovação usado já foi gasto: rode com --dry-run de novo para pegar outro e repita.'],
  RESET_JOURNAL_FAILED: [9, 'The change could not be recorded in the journal ({key}), so everything was put back. Nothing was removed. An approval token you used is spent: run with --dry-run again to get a new one, then repeat.', 'Não foi possível registrar a mudança no diário ({key}), então tudo foi devolvido ao lugar. Nada foi removido. Um token de aprovação usado já foi gasto: rode com --dry-run de novo para pegar outro e repita.'],
  RESET_STRANDED: [9, 'The reset stopped and some files could not be put back. They are safe in `{key}`: copy the contents of `{key}` back by hand into the aipex folder that holds `state/` (for example `{key}/state/overrides.json` goes to `<aipex folder>/state/overrides.json`, not to `state/state/`). An approval token you used is spent: run with --dry-run again to get a new one.', 'O reset parou e alguns arquivos não puderam ser devolvidos. Eles estão a salvo em `{key}`: copie o conteúdo de `{key}` de volta à mão para a pasta do aipex que contém `state/` (por exemplo, `{key}/state/overrides.json` vai para `<pasta do aipex>/state/overrides.json`, e não para `state/state/`). Um token de aprovação usado já foi gasto: rode com --dry-run de novo para pegar outro.'],
  EXPIRES_BAD: [2, '`{key}` is not a time in the future (30m, 2h, 1d, fri, eod, eow or ISO 8601).', '`{key}` não é um momento futuro (30m, 2h, 1d, fri, eod, eow ou ISO 8601).'],
  EXPIRES_TOO_LONG: [3, 'A temporary change lasts at most 7 days when it raises and 30 days when it lowers; for longer, use a normal edit (without --expires).', 'Uma mudança temporária dura no máximo 7 dias quando aumenta e 30 quando reduz; para mais, faça uma edição normal (sem --expires).'],
  EXPIRES_REQUIRED: [2, '`{key}` is only temporary: give --expires.', '`{key}` é só temporária: informe --expires.'],
  WHY_REQUIRED: [2, 'A change made by the AI (`--via skill`) needs --why.', 'Uma mudança feita pela IA (`--via skill`) precisa de --why.'],
  APPROVAL_REQUIRED: [5, 'This needs your yes. Run it at a terminal, or run it with --dry-run at a terminal and repeat with AIPEX_HUMAN_APPROVAL=<token>. Nothing was written.', 'Isto precisa do seu sim. Rode num terminal, ou rode com --dry-run num terminal e repita com AIPEX_HUMAN_APPROVAL=<token>. Nada foi gravado.'],
  APPROVAL_INVALID: [5, 'The approval token is not valid for this change. Nothing was written.', 'O token de aprovação não vale para esta mudança. Nada foi gravado.'],
  UNDO_UNSUPPORTED: [7, '`{key}` cannot be undone by this command (accounts and catalog changes keep a snapshot in your user state folder).', '`{key}` não pode ser desfeita por este comando (mudanças de conta e catálogo guardam uma cópia na sua pasta de estado de usuário).'],
  ADJ_UNDO_SCOPE: [3, '`{key}` is not an adjustment of this workspace, or its file is not one of the two adjustment files: nothing was touched.', '`{key}` não é um ajuste deste workspace, ou o arquivo dele não é um dos dois arquivos de ajustes: nada foi tocado.'],
  ADJ_UNDO_CHANGED: [9, '`{key}` changed since that adjustment (or the file cannot be read, or the restored item would not fit); undo would overwrite it, so nothing was written.', '`{key}` mudou depois desse ajuste (ou o arquivo não pode ser lido, ou o item restaurado não caberia); desfazer sobrescreveria, então nada foi gravado.'],
  ADJ_UNDO_APPROVE: [7, '`{key}` has no line change to undo (an approval or a no-op edit); use `aipex adjust pause` or `remove`.', '`{key}` não tem mudança de linha para desfazer (uma aprovação ou edição sem efeito); use `aipex adjust pause` ou `remove`.'],
  IMPORT_BAD: [3, '`{key}` is not a valid AIPEx preset file (a plain regular JSON file under 64 KB, schema aipex/preset/1).', '`{key}` não é um arquivo de preset válido do AIPEx (um JSON comum, regular, com menos de 64 KB, schema aipex/preset/1).'],
  IMPORT_KEY: [3, '`{key}` is not a setting a preset may carry.', '`{key}` não é uma configuração que um preset pode trazer.'],
  SCHEMA_NEWER: [3, '`{key}` was written by a newer AIPEX. Update before editing.', '`{key}` foi escrito por uma versão mais nova do AIPEX. Atualize antes de editar.'],
  SCHEMA_OLD: [3, '`{key}` has an old schema version and there is no migration step for it.', '`{key}` tem uma versão de schema antiga e não há passo de migração para ela.'],
  NOT_BUILT: [2, '`{key}` is not built: it would run an editor, so it is left to a hand edit.', '`{key}` não existe: abriria um editor, então fica para a edição à mão.'],
  ADJ_BUDGET: [3, 'Undoing `{key}` would leave more than 15 active adjustments or overflow the session block (team and local together). Nothing was written: remove or pause one first.', 'Desfazer `{key}` deixaria mais de 15 ajustes ativos ou estouraria o bloco da sessão (time e local juntos). Nada foi gravado: remova ou pause um antes.'],
  ADJ_UNDO_WRITE: [3, '`{key}` could not be written back (read-only or in use); nothing was changed.', '`{key}` não pôde ser gravado de volta (somente leitura ou em uso); nada foi alterado.'],
  PROFILE_EXISTS: [3, 'The profile or file `{key}` already exists.', 'O perfil ou arquivo `{key}` já existe.'],
};
const RT = ' Un token de aprobación que usaste ya se gastó: ejecuta con --dry-run de nuevo para obtener otro y repite.';
const M_ES = {
  USAGE: 'Uso: aipex config set <clave> <valor> [--layer L] [--why "..."] [--expires 2h] [--dry-run] | aipex explain <clave> | aipex history | aipex undo [id] | aipex profile list|use|diff|create | aipex export [--out f] | aipex overrides list|cancel <id>|extend <id> <duración> | aipex config get|unset <clave> | aipex reset [--layer L] [--keys glob] | aipex import <archivo> | aipex validate | aipex config migrate',
  UNKNOWN_KEY: '`{key}` no es una configuración.{hint}',
  UNKNOWN_PROFILE: '`{key}` no es un perfil.',
  UNKNOWN_CHANGE: 'No existe el cambio `{key}` para deshacer.',
  UNKNOWN_OVERRIDE: 'No existe la sobrescritura activa `{key}`.',
  LAYER_NOT_ALLOWED: '`{key}` no se puede escribir en esta capa.',
  ACCOUNT_KEY: '`{key}` es un dato de tu cuenta: lo respondes tú, con `aipex account add`, nunca por aquí.',
  PAUSE_KEY: 'Solo `aipex pause` y `aipex resume` cambian `{key}`.',
  EXEC_KEY: '`{key}` ejecuta un comando: edita a mano tu config.json de usuario.',
  SECRET_IN_CONFIG: 'El valor de `{key}` parece un secreto, así que se rechaza.',
  FILE_UNREADABLE: '`{key}` no es un JSON legible; corrígelo o elimínalo.',
  OTHER_WORKSPACE: '`{key}` es de otro workspace: ejecútalo dentro de él (o con --workspace).',
  NO_STATE_DIR: 'No hay un workspace de AIPe aquí para la capa workspace.',
  CONFIG_INVALID: 'La configuración no cargaría con este cambio, así que se rechaza.',
  CONFIG_CONCURRENT: 'Un archivo cambió durante la ejecución; ejecútalo de nuevo.',
  RESET_BUSY: 'Otro proceso de aipex está escribiendo la configuración ahora mismo. No se eliminó nada.'+RT,
  RESET_CONCURRENT: 'Un archivo cambió durante la ejecución (CONFIG_CONCURRENT). No se eliminó nada.'+RT,
  RESET_MOVE_FAILED: 'El sistema rechazó mover los archivos ({key}). No se eliminó nada.'+RT,
  RESET_JOURNAL_FAILED: 'No se pudo registrar el cambio en el diario ({key}), así que todo volvió a su lugar. No se eliminó nada.'+RT,
  RESET_STRANDED: 'El reset se detuvo y algunos archivos no se pudieron devolver. Están a salvo en `{key}`: copia a mano el contenido de `{key}` de vuelta a la carpeta de aipex que contiene `state/` (por ejemplo, `{key}/state/overrides.json` va a `<carpeta de aipex>/state/overrides.json`, y no a `state/state/`). Un token de aprobación que usaste ya se gastó: ejecuta con --dry-run de nuevo para obtener otro.',
  EXPIRES_BAD: '`{key}` no es un momento futuro (30m, 2h, 1d, fri, eod, eow o ISO 8601).',
  EXPIRES_TOO_LONG: 'Un cambio temporal dura como máximo 7 días cuando aumenta y 30 cuando reduce; para más, haz una edición normal (sin --expires).',
  EXPIRES_REQUIRED: '`{key}` es solo temporal: indica --expires.',
  WHY_REQUIRED: 'Un cambio hecho por la IA (`--via skill`) necesita --why.',
  APPROVAL_REQUIRED: 'Esto necesita tu sí. Ejecútalo en una terminal, o ejecútalo con --dry-run en una terminal y repite con AIPEX_HUMAN_APPROVAL=<token>. No se escribió nada.',
  APPROVAL_INVALID: 'El token de aprobación no vale para este cambio. No se escribió nada.',
  UNDO_UNSUPPORTED: '`{key}` no se puede deshacer con este comando (los cambios de cuenta y catálogo guardan una copia en tu carpeta de estado de usuario).',
  ADJ_UNDO_SCOPE: '`{key}` no es un ajuste de este workspace, o su archivo no es uno de los dos archivos de ajustes: no se tocó nada.',
  ADJ_UNDO_CHANGED: '`{key}` cambió después de ese ajuste (o el archivo no se puede leer, o el ítem restaurado no cabría); deshacer lo sobrescribiría, así que no se escribió nada.',
  ADJ_UNDO_APPROVE: '`{key}` no tiene un cambio de línea que deshacer (una aprobación o una edición sin efecto); usa `aipex adjust pause` o `remove`.',
  IMPORT_BAD: '`{key}` no es un archivo de preset válido de AIPEx (un JSON común, regular, de menos de 64 KB, schema aipex/preset/1).',
  IMPORT_KEY: '`{key}` no es una configuración que un preset pueda traer.',
  SCHEMA_NEWER: '`{key}` lo escribió una versión más nueva de AIPEX. Actualiza antes de editar.',
  SCHEMA_OLD: '`{key}` tiene una versión de schema antigua y no hay paso de migración para ella.',
  NOT_BUILT: '`{key}` no existe: abriría un editor, así que queda para la edición a mano.',
  ADJ_BUDGET: 'Deshacer `{key}` dejaría más de 15 ajustes activos o desbordaría el bloque de la sesión (equipo y local juntos). No se escribió nada: quita o pausa uno antes.',
  ADJ_UNDO_WRITE: '`{key}` no se pudo escribir de vuelta (solo lectura o en uso); no se cambió nada.',
  PROFILE_EXISTS: 'El perfil o archivo `{key}` ya existe.',
};
for (const k of Object.keys(M)) M[k] = [...M[k].slice(0, 3), M_ES[k] ?? M[k][3] ?? M[k][1]];

export const I18N_TABLES = { M };

class Fail extends Error { constructor(id, key = '', extra = {}) { super(id); this.id = id; this.key = key; this.extra = extra; } }
const errorOf = (id, key, extra = {}) => {
  const [, en, pt, es] = M[id];
  const fill = (s) => s.split('{key}').join(key).split('{hint}').join(extra.suggest ? ` ${extra.suggest}?` : '');
  return { id, key: key || null, message_en: fill(en), message_pt: fill(pt), message_es: fill(es) };
};

// ---- small helpers

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const getAt = (o, p) => p.reduce((x, k) => (isObj(x) ? x[k] : undefined), o);
function setAt(o, p, v) {
  const [k, ...rest] = p;
  if (!rest.length) { if (v === undefined) delete o[k]; else o[k] = v; return o; }
  if (!isObj(o[k])) { if (v === undefined) return o; o[k] = {}; }
  setAt(o[k], rest, v);
  if (!Object.keys(o[k]).length) delete o[k];
  return o;
}
export const SECRET = /(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|xox[abprs]-[\w-]{10,}|eyJ[\w-]{10,}\.[\w-]{10,}\.|-----BEGIN [A-Z ]*PRIVATE KEY)/;
export const hasSecret = (v) => SECRET.test(JSON.stringify(v ?? null));

/** Which file holds a key and the path inside it (`policy.json` holds the policy object itself). */
const place = (key) => { const s = key.split('.'); return s[0] === 'policy' ? { file: 'policy', path: s.slice(1) } : { file: 'config', path: s }; };

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
const suggest = (key) => KEY_PATTERNS().find((k) => distance(k.replace('.*', ''), key) <= 2);

/** The row of a settable key; `policy.permissiveness` alone is the scalar form of its per-billing map. */
const UNSAFE_SEG = /(^|\.)(__proto__|constructor|prototype)(\.|$)/;
const specFor = (key) => (UNSAFE_SEG.test(key) ? null : key === 'policy.permissiveness' ? keySpec('policy.permissiveness.free') : keySpec(key));
const docFor = (key) => { const s = specFor(key); return s ? KEY_DOCS[s.key] : null; };

function refuseKey(key) {
  if (/^(accounts|approvals|approvers)([.[]|$)/.test(key)) throw new Fail('ACCOUNT_KEY', key);
  if (key === 'policy.pause') throw new Fail('PAUSE_KEY', key);
  if (/command/i.test(key) || /^limits\.(cli|manualCaps)(\.|$)/.test(key) || key === 'sessionIdEnv') throw new Fail('EXEC_KEY', key);
  if (!specFor(key) || key.includes('*')) throw new Fail('UNKNOWN_KEY', key, { suggest: suggest(key) });
}

// ---- time (012 §5)

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const UNIT = { m: 60e3, h: 3600e3, d: 86400e3 };
/** `30m`, `2h`, `1d`, `eod`, `eow`, `fri`, `fri 18:00`, ISO 8601 -> epoch ms (local time), or NaN. */
export function parseUntil(text, at) {
  const t = String(text).trim().toLowerCase();
  const rel = /^(\d+)([mhd])$/.exec(t);
  if (rel) return at + Number(rel[1]) * UNIT[rel[2]];
  const day = /^(eod|eow|sun|mon|tue|wed|thu|fri|sat)(?:[ t](\d{1,2}):(\d{2}))?$/.exec(t);
  if (!day) return /^\d{4}-\d{2}-\d{2}/.test(t) ? Date.parse(String(text).trim()) : NaN;
  const d = new Date(at);
  const ahead = day[1] === 'eod' ? 0 : day[1] === 'eow' ? (7 - d.getDay()) % 7 : (DAYS.indexOf(day[1]) - d.getDay() + 7) % 7 || 7;
  d.setDate(d.getDate() + ahead);
  if (day[2] !== undefined) d.setHours(Number(day[2]), Number(day[3]), 0, 0); else d.setHours(23, 59, 59, 0);
  return d.getTime();
}

// ---- effective before/after and what the difference costs (012 §4.3)

/** Env without AIPEX overrides of keys: they must not hide what a file change does. */
const bare = (env) => Object.fromEntries(['HOME', 'USERPROFILE', 'AIPEX_HOME', 'AIPEX_NOW'].filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));

function load(ctx, { overlay, workspace = null } = {}) {
  const r = loadEffectiveConfig({ workspace, env: bare(ctx.env), now: ctx.now, overlay });
  return r.ok ? { effective: r.effective, errors: [] } : { effective: null, errors: r.errors };
}

function flat(v, prefix, out) {
  if (isObj(v)) for (const [k, x] of Object.entries(v)) flat(x, prefix ? `${prefix}.${k}` : k, out);
  else out.set(prefix, v);
  return out;
}
function flatEffective(e) {
  const out = new Map([['policy.preset', e.preset]]);
  for (const s of ['policy', 'limits', 'agentistics', 'hints', 'reports', 'cortex', 'value']) if (e[s]) flat(e[s], s, out);
  return out;
}

const direction = (key, from, to) => directionOf(key, specFor(key), docFor(key)?.[0], from, to);

/** The differences between two effective objects, freezes and allowances included. */
function compare(before, after) {
  const a = flatEffective(before); const b = flatEffective(after);
  const rows = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const from = a.get(key); const to = b.get(key);
    if (same(from, to)) continue;
    const dir = direction(key, from, to);
    rows.push({ key, from: from ?? null, to: to ?? null, dir, risk: docFor(key)?.[0], blind: dir > 0 && direction(key, to, from) > 0 }); // blind: no way to tell which way
  }
  for (const [f, list] of Object.entries(before.overrides.freeze)) {
    const now = after.overrides.freeze[f];
    if (!same(list, now)) rows.push({ key: `freeze.${f}`, from: list, to: now, dir: list.some((x) => !now.includes(x)) ? 1 : -1, risk: 'spend' });
  }
  const allow = (e) => e.approvals.allowances.map((x) => `${x.target} ${x.kinds.join(',')}`.trim());
  const [wa, wb] = [allow(before), allow(after)];
  if (!same(wa, wb)) rows.push({ key: 'allow', from: wa, to: wb, dir: wb.some((x) => !wa.includes(x)) ? 1 : -1, risk: 'permission' });
  return rows;
}

function judge(rows) {
  const up = rows.filter((r) => r.dir > 0);
  return {
    raisesSpend: up.some((r) => r.risk === 'spend'),
    raisesPermissiveness: up.some((r) => r.risk === 'permission'),
    raises: up.length > 0, lowers: rows.some((r) => r.dir < 0), blind: up.length > 0 && up.every((r) => r.blind),
  };
}

/** The lowest permissiveness that applies to an account you have (subscription when there is none). */
function level(effective) {
  const kinds = effective.accounts.map((a) => a.billing).filter((b) => BILLINGS.includes(b));
  return Math.min(...(kinds.length ? kinds : ['subscription']).map((b) => effective.policy.permissiveness[b]));
}

const needsYes = (j, effective, layer) => j.raises || layer === 'workspace' || (j.lowers && level(effective) === 0);

function effectSentence(rows, j, until) {
  const parts = rows.map((r) => `${r.key}: ${JSON.stringify(r.from)} -> ${JSON.stringify(r.to)}`).join('; ') || 'no change in the effective configuration';
  const what = j.refused ? 'would be refused by the loader without your yes: it counts as a raise against your files' : j.raises ? (j.blind ? 'changes a key whose direction AIPEx cannot tell, so it counts as a raise' : j.raisesSpend ? 'raises spend' : 'raises permissiveness') : j.lowers ? 'lowers spend or permissiveness' : 'is neutral';
  return `${parts}. It ${what}${until ? `, temporary until ${until}` : ''}.`;
}

// ---- the approval gate and the envelope

function newCtx(o, io) {
  const env = io.env;
  const lang = o.lang || envLang(env);
  const now = nowMs(undefined, env); // AIPEX_NOW only under the test runner, like approvals.mjs (N14, N16)
  const workspace = o.workspace ? path.resolve(o.workspace) : findWorkspace(env);
  return { ...io, o, env, lang, now, workspace, warnings: [] };
}

const out = (ctx, data, lines, code = 0, needsApproval = null, errors = []) => {
  if (ctx.o.json) ctx.log(JSON.stringify({ ok: !errors.length, command: ctx.command, schemaVersion: 1, data, warnings: ctx.warnings, errors, needsApproval }, null, 2));
  else if (!ctx.o.quiet) for (const l of lines) ctx.log(l);
  return code;
};

/**
 * The single gate of §4.3. Returns `{ done }` (exit code: dry run), or `{ approvedBy, spend }` to go on.
 * `bind` ties a token to the content it was issued for.
 */
function gate(ctx, { op, bind, need, judged, data, summary, scope = null }) {
  // `scope`: the workspace a change is for, so a token approved for one place is no good in another (N1)
  const changeId = `cfg-${sha(JSON.stringify(scope ? [...op, { workspace: scope }] : op)).slice(0, 16)}`;
  const approval = { id: changeId, summary, raisesSpend: judged.raisesSpend, raisesPermissiveness: judged.raisesPermissiveness };
  if (ctx.o.dryRun) {
    const lines = [summary];
    if (need) {
      const issued = issueApproval(changeId, { env: ctx.env, now: ctx.now, bind, ...(ctx.terminal ? { terminal: ctx.terminal } : {}) });
      const [wid, wen, wpt] = issued.id === 'APPROVAL_STORE' ? ['APPROVAL_STORE', APPROVAL_STORE_EN, APPROVAL_STORE_PT] : ['NO_TERMINAL', NO_TERMINAL_EN, NO_TERMINAL_PT];
      lines.push(ctx.lang === 'es' ? (issued.ok ? 'Necesita tu sí: el token fue a esta terminal.' : (wid === 'APPROVAL_STORE' ? APPROVAL_STORE_ES : NO_TERMINAL_ES))
        : issued.ok ? 'Needs your yes: the token went to this terminal. / Precisa do seu sim: o token foi para este terminal.'
        : `${wen} / ${wpt}`);
      if (!issued.ok) ctx.warnings.push({ id: wid, message_en: wen, message_pt: wpt, message_es: wid === 'APPROVAL_STORE' ? APPROVAL_STORE_ES : NO_TERMINAL_ES }); // 040 R4: the reason is in the JSON too
      return { done: out(ctx, { ...data, dryRun: true, tokenIssued: issued.ok }, lines, issued.ok ? 0 : 5, approval) };
    }
    return { done: out(ctx, { ...data, dryRun: true }, lines) };
  }
  if (!need) return { approvedBy: 'none-needed' };
  const token = ctx.env.AIPEX_HUMAN_APPROVAL;
  const refuse = (id) => ({ done: out(ctx, data, [`${summary}`, errorOf(id)[`message_${ctx.lang}`]], 5, approval, [errorOf(id)]) });
  if (token) {
    if (!checkApproval(changeId, token, { env: ctx.env, now: ctx.now, bind })) return refuse('APPROVAL_INVALID');
    // single use: spent before anything is written, so two processes cannot both use it (N6)
    if (!consumeApproval(changeId, token, { env: ctx.env, now: ctx.now, bind })) return refuse('APPROVAL_INVALID');
    return { approvedBy: 'human' };
  }
  const reader = makeReader(ctx.input);
  if (!reader) return refuse('APPROVAL_REQUIRED');
  const say = ctx.o.json ? ctx.err : ctx.log;
  say(summary);
  const q = makeAsk({ reader, log: say, lang: ctx.lang });
  if (!q.yesNo(L(ctx.lang, 'Apply? [y/N]', 'Aplicar? [s/N]', '¿Aplicar? [s/N]'))) return refuse('APPROVAL_REQUIRED');
  return { approvedBy: 'human' };
}

const actorOf = (ctx) => (ctx.o.via === 'skill' ? { kind: 'ai', label: 'config-chat' } : ctx.actor || { kind: 'human', label: 'cli' });
const newChangeId = (at) => `ch-${new Date(at).toISOString().replace(/[-:]/g, '').slice(0, 15)}-${crypto.randomBytes(2).toString('hex')}`;

// ---- file layers

/** The two files of a layer, parsed (without schema/version), with the hash read. */
function readFiles(ctx, layer) {
  const files = {};
  for (const name of ['policy', 'config']) {
    const file = layer === 'workspace' ? wsPath(ctx.workspace, name) : userPath(ctx.env, name);
    const raw = readText(file);
    let obj = {};
    if (raw !== null) {
      try { const j = JSON.parse(raw); if (!isObj(j)) throw new Error('shape'); const { schema, version, ...rest } = j; if (version !== undefined && version !== 1) throw new Fail('SCHEMA_NEWER', `${name}.json`); obj = rest; } catch (e) { throw e instanceof Fail ? e : new Fail('FILE_UNREADABLE', `${name}.json`); }
    }
    files[name] = { file, obj, next: clone(obj), hash: raw === null ? null : sha(raw), changed: false };
  }
  return files;
}

/** `edits`: `[{ key, to }]` (`to` undefined removes). Writes one layer, gated and journaled. */
function writeLayer(ctx, { layer, edits, op, why, revertOf = null, via, allowEmpty = false }) {
  if (layer === 'workspace' && !ctx.workspace) throw new Fail('NO_STATE_DIR');
  const files = readFiles(ctx, layer);
  const changes = [];
  for (const { key, to } of edits) {
    const { file, path: p } = place(key);
    const from = getAt(files[file].next, p);
    if (same(from, to)) continue;
    setAt(files[file].next, p, clone(to));
    files[file].changed = true;
    changes.push({ file, key, from: from === undefined ? null : clone(from), to: to === undefined ? null : clone(to) });
  }
  if (!changes.length && !allowEmpty) return out(ctx, { changed: false, changeId: null, diff: [] }, ['Already so; nothing to write. / Já está assim; nada a gravar.']);
  const workspace = layer === 'workspace' ? ctx.workspace : null;
  const overlay = Object.fromEntries(Object.entries(files).filter(([, f]) => f.changed).map(([n, f]) => [f.file, fileBody(n, f.next)]));
  const noOverrides = { [userPath(ctx.env, 'overrides')]: null };
  const before = load(ctx, { workspace, overlay: noOverrides });
  const after = load(ctx, { workspace, overlay: { ...noOverrides, ...overlay } });
  const known = new Set(before.errors.map((e) => `${e.id}|${e.key}`));
  const fresh = after.errors.filter((e) => !known.has(`${e.id}|${e.key}`));
  if (fresh.length) return out(ctx, null, fresh.map((e) => `${e.id}: ${e[`message_${ctx.lang}`]}`), 3, null, fresh);
  if (!before.effective || !after.effective) { const es = before.errors; return out(ctx, null, es.map((e) => `${e.id}: ${e[`message_${ctx.lang}`]}`), 3, null, es); }
  if (workspace) {
    const w = loadEffectiveConfig({ workspace, env: bare(ctx.env), now: ctx.now, overlay: { ...noOverrides, ...overlay } });
    ctx.warnings.push(...w.warnings.filter((x) => x.id === 'WORKSPACE_LOOSENS').map((x) => ({ ...x, message: messages(x.id, x.key)[`message_${ctx.lang}`] })));
  }
  // an active override may not survive the new value (a saving that makes it raise): say so before writing
  // in every place an override reaches: this workspace, outside any, and each workspace an override is scoped to (B6)
  const places = new Set([ctx.workspace, null]);
  if (layer === 'user') for (const o of overridesFile(ctx).list) if (typeof o.workspace === 'string' && path.isAbsolute(o.workspace) && fs.existsSync(o.workspace)) places.add(o.workspace);
  const clash = [];
  for (const place of places) {
    const was = new Set(load(ctx, { workspace: place }).errors.map((e) => `${e.id}|${e.key}`));
    clash.push(...load(ctx, { workspace: place, overlay }).errors.filter((e) => !was.has(`${e.id}|${e.key}`) && !clash.some((c) => c.id === e.id && c.key === e.key)));
  }
  if (clash.length) return out(ctx, null, clash.map((e) => `${e.id}: ${e[`message_${ctx.lang}`]} (aipex overrides cancel ${e.key})`), 3, null, clash);
  const rows = compare(before.effective, after.effective);
  const judged = judge(rows);
  const diff = changes.map((c) => ({ layer, key: c.key, from: c.from, to: c.to }));
  const effect = effectSentence(rows.length ? rows : diff, judged);
  const summary = `${layer}: ${diff.map((d) => `${d.key} ${JSON.stringify(d.from)} -> ${JSON.stringify(d.to)}`).join('; ')}\n${effect}`;
  const data = { changed: false, changeId: null, diff, effect, temporary: false, raisesSpend: judged.raisesSpend, raisesPermissiveness: judged.raisesPermissiveness };
  const hashes = Object.fromEntries(Object.entries(files).map(([n, f]) => [n, f.hash]));
  const g = gate(ctx, { op, bind: JSON.stringify(hashes), need: ctx.forceYes || needsYes(judged, before.effective, layer), judged, data, summary, scope: layer === 'workspace' ? ctx.workspace : null });
  if ('done' in g) return g.done;
  const releaseConfig = acquireConfigLock(ctx.env); // the common lock first, then the specific ones (R2-N5); after the gate, never held for a person
  if (!releaseConfig) throw new Fail('CONFIG_BUSY');
  let w;
  try {
  pruneLocked(ctx);
  w = applyChange({
    env: ctx.env, workspace, layer, now: ctx.now, tolerateExisting: true, revertOf,
    files: Object.fromEntries(Object.entries(files).map(([n, f]) => [n, f.next])), before: hashes,
    changes: changes.map((c) => ({ ...c, raisesSpend: judged.raisesSpend, raisesPermissiveness: judged.raisesPermissiveness })),
    via: via || ctx.o.via || 'cli', why, actor: actorOf(ctx), approvedBy: g.approvedBy,
    extra: ctx.o.via === 'skill' ? { saw: effect } : {},
  });
  } finally { try { releaseConfig(); } catch { /* a failed release must not hide the result or the real error */ } }
  if (!w.ok) throw new Fail(w.id);
  return out(ctx, { ...data, changed: true, changeId: w.id }, [summary, `${w.id} applied. Undo: aipex undo ${w.id}`]);
}

// ---- overrides (012 §5)

/** The pruning rewrites `overrides.json`, so it takes the writers' lock; held by another writer, it waits for the next write (N23). */
function pruneLocked(ctx) {
  const release = acquireLock(`${userPath(ctx.env, 'overrides')}.lock`, [userDir(ctx.env)]);
  if (!release) return;
  try { pruneExpiredOverrides({ env: ctx.env }); } finally { release(); }
}

const overridesFile = (ctx) => {
  const raw = readText(userPath(ctx.env, 'overrides'));
  if (raw === null) return { list: [] };
  try { const j = JSON.parse(raw); return { list: Array.isArray(j.overrides) ? j.overrides.filter(isObj) : [] }; } catch { throw new Fail('FILE_UNREADABLE', 'overrides.json'); }
};
const overridesBody = (list) => `${JSON.stringify({ schema: 'aipex/overrides/1', version: 1, overrides: list }, null, 2)}\n`;
const live = (ctx, list) => list.filter((o) => Date.parse(o.expiresAt) > ctx.now);
/** The scope a new override gets: the workspace id, else its resolved path, else global (null) (B6). */
/** Is the record's `workspace` this run's scope? Compared by real path, so a symlink and its target are one place (N21). */
const inScope = (ctx, w) => (w == null ? !ctx.workspace : !!ctx.workspace && scopeOf(ctx.workspace).has(w));
const scopeName = (ctx) => (ctx.workspace ? scopeOf(ctx.workspace).name : null);

/** Entries read from the team journal (`.aipex/journal.jsonl`, committed): not the user's own record, so never trusted for local scope (QA-UNDO-r1 N1). */
const FROM_TEAM = new WeakSet();
function readJournal(ctx) {
  const files = [userPath(ctx.env, 'journal'), ...(ctx.workspace ? [wsPath(ctx.workspace, 'journal')] : [])];
  const entries = [];
  for (const f of files) {
    for (const line of (readText(f) || '').split('\n')) {
      try { const e = JSON.parse(line); if (isObj(e) && typeof e.key === 'string') { entries.push(e); if (f !== files[0]) FROM_TEAM.add(e); } } catch { /* blank or torn */ }
    }
  }
  return entries.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

const nextOverrideId = (ctx, list) => {
  const used = [...list.map((o) => o.id), ...readJournal(ctx).map((e) => e.key.replace(/^overrides\./, ''))];
  return `ov-${Math.max(0, ...used.map((x) => Number(/^ov-(\d+)$/.exec(x)?.[1] || 0))) + 1}`;
};

/** The effective configuration with `list` as the active overrides, as the loader will read them (`approvedBy` as it is). `asHuman` judges the effect as if approved. */
const simOverrides = (ctx, list, asHuman = false) => load(ctx, { workspace: ctx.workspace, overlay: { [userPath(ctx.env, 'overrides')]: overridesBody(asHuman ? list.map((o) => ({ ...o, approvedBy: 'human' })) : list) } });

/** Does this override, by its own effect, raise spend or permissiveness? Compares the world with and without it; fails closed. */
function overrideRaises(ctx, cur) {
  const all = live(ctx, overridesFile(ctx).list);
  const [a, b] = [simOverrides(ctx, all.filter((o) => o.id !== cur.id), true), simOverrides(ctx, all, true)];
  return !!cur.allow || !a.effective || !b.effective || judge(compare(a.effective, b.effective)).raises;
}

/** Replaces records of `overrides.json`: `edits` is `[{ id, to }]` (`to` null removes). Gated and journaled. */
function writeOverrides(ctx, { edits, op, why, revertOf = null, expiresAt = null, forceRaise = false }) {
  const { list } = overridesFile(ctx);
  const current = live(ctx, list);
  const next = current.slice();
  const changes = [];
  for (const { id, to } of edits) {
    const i = next.findIndex((o) => o.id === id);
    const from = i < 0 ? null : next[i];
    if (to === null) { if (i >= 0) next.splice(i, 1); } else if (i < 0) next.push(to); else next[i] = to;
    changes.push({ key: `overrides.${id}`, from, to });
  }
  const file = userPath(ctx.env, 'overrides');
  // an override is only judged where it applies: elsewhere its effect would read as nothing
  const here = scopeName(ctx);
  // taking a global one, or one whose workspace is gone, away (it only lowers) is allowed from anywhere
  const away = changes.find((c) => !inScope(ctx, (c.from || c.to)?.workspace) && !(c.to === null && (c.from?.workspace == null || (typeof c.from.workspace === 'string' && !fs.existsSync(c.from.workspace)))));
  if (away) throw new Fail('OTHER_WORKSPACE', away.key);
  const removeOnly = edits.every((e) => e.to === null); // cancelling only lowers, so it never waits on the loader being whole (B6)
  const edited = new Set(edits.map((e) => e.id));
  const asLoaded = next.map((o) => (edited.has(o.id) && o.approvedBy !== 'human' ? { ...o, approvedBy: 'none-needed' } : o));
  const before = simOverrides(ctx, current);
  const after = simOverrides(ctx, next, true);
  const known = new Set(before.errors.map((e) => `${e.id}|${e.key}`));
  // what the loader itself will say about the records as they will be written: an edited one it calls an unapproved raise is a raise here (B5)
  const loaded = simOverrides(ctx, asLoaded);
  const unapproved = loaded.errors.some((e) => e.id === 'OVERRIDE_UNAPPROVED' && edited.has(e.key) && !known.has(`${e.id}|${e.key}`));
  const bad = [...after.errors, ...loaded.errors.filter((e) => !(e.id === 'OVERRIDE_UNAPPROVED' && edited.has(e.key)))].filter((e) => !known.has(`${e.id}|${e.key}`));
  const whole = before.effective && after.effective;
  if (!removeOnly && (bad.length || !whole)) {
    const es = bad.length ? bad : before.errors.length ? before.errors : after.errors;
    return out(ctx, null, es.map((e) => `${e.id}: ${e[`message_${ctx.lang}`]}`), 3, null, es);
  }
  const rows = whole ? compare(before.effective, after.effective) : [];
  // each edited record is also judged alone, against the files with no override at all: another one covering it must not make it look neutral (B4)
  const bare0 = removeOnly ? { effective: null } : simOverrides(ctx, [], true);
  const shortened = (e) => { const f = changes.find((c) => c.key === `overrides.${e.id}`)?.from; return f && e.to && Date.parse(e.to.expiresAt) < Date.parse(f.expiresAt) && same({ ...f, expiresAt: 0, approvedBy: 0 }, { ...e.to, expiresAt: 0, approvedBy: 0 }); };
  const alone = edits.some((e) => e.to && !shortened(e) && (e.to.allow || !bare0.effective || (() => { const s = simOverrides(ctx, [e.to], true); return !s.effective || judge(compare(bare0.effective, s.effective)).raises; })()));
  // taking an override away (or shortening it) returns a key to the files' value: that lowers, whatever the key's direction
  const removal = edits.every((e) => e.to === null || shortened(e));
  if (removal && bare0.effective) for (const r of rows) if (r.dir > 0 && same(r.to, flatEffective(bare0.effective).get(r.key)) && direction(r.key, r.to, r.from) > 0) r.dir = -1;
  const judged = judge(rows);
  const global = !removeOnly && edits.some((e) => e.to && e.to.workspace == null); // applies in every workspace: only with a yes (B6)
  if (forceRaise || alone || unapproved) { judged.raises = true; judged.raisesSpend = true; if (!forceRaise && !alone) judged.refused = true; }
  // the longest reach is measured on the real clock as well, so an injected clock cannot stretch it (N16)
  const span = Math.max(0, ...edits.filter((e) => e.to).map((e) => Date.parse(e.to.expiresAt) - Math.min(ctx.now, Date.now())));
  if (span > (judged.raises || global ? 7 : 30) * UNIT.d) throw new Fail('EXPIRES_TOO_LONG');
  const diff = changes.map((c) => ({ layer: 'session', key: c.key, from: c.from, to: c.to }));
  const effect = effectSentence(rows, judged, expiresAt) + (global ? ' It is global (every workspace), so it needs your yes.' : here ? ` It applies to the workspace ${here}.` : '');
  const data = { changed: false, changeId: null, diff, effect, temporary: true, expiresAt, raisesSpend: judged.raisesSpend, raisesPermissiveness: judged.raisesPermissiveness };
  const need = needsYes(judged, before.effective || { accounts: [], policy: { permissiveness: {} } }, 'session') || global;
  const g = gate(ctx, { op, bind: JSON.stringify(current), need, judged, data, summary: effect, scope: here || ctx.workspace || null });
  if ('done' in g) return g.done;
  const roots = [userDir(ctx.env)];
  const release = acquireLock(`${file}.lock`, roots); // one writer at a time: check, write and post-check are one step (N19)
  if (!release) throw new Fail('CONFIG_BUSY');
  try {
    return commitOverrides();
  } finally { release(); }

  function commitOverrides() {
  pruneExpiredOverrides({ env: ctx.env });
  if (!same(live(ctx, overridesFile(ctx).list), current)) throw new Fail('CONFIG_CONCURRENT');
  const change = newChangeId(ctx.now);
  const keep = (o) => (o.approvedBy === 'human' ? 'human' : g.approvedBy); // a yes once given is never downgraded
  const lines = changes.map((c, i) => JSON.stringify({
    schema: 'aipex/journal/1', id: `${change}-${i + 1}`, change, at: new Date(ctx.now).toISOString(), layer: 'session', key: c.key, from: c.from,
    to: c.to && { ...c.to, approvedBy: keep(c.to) }, actor: actorOf(ctx), why, via: ctx.o.via || 'cli', approvedBy: g.approvedBy,
    raisesSpend: judged.raisesSpend, raisesPermissiveness: judged.raisesPermissiveness, expiresAt, revertOf, ...(ctx.o.via === 'skill' ? { saw: effect } : {}),
  }));
  const touched = new Set(edits.map((e) => e.id));
  const original = readText(file);
  const body = overridesBody(next.map((o) => (touched.has(o.id) ? { ...o, approvedBy: keep(o) } : o)));
  writeGuarded(file, body, roots);
  // the real loader, nothing simulated: whatever it newly refuses is undone and nothing is journaled (B5)
  const seen = new Set(before.errors.map((e) => `${e.id}|${e.key}`));
  const real = loadEffectiveConfig({ workspace: ctx.workspace, env: bare(ctx.env), now: ctx.now });
  const fresh = real.ok ? [] : real.errors.filter((e) => !seen.has(`${e.id}|${e.key}`));
  if (fresh.length) {
    if (readText(file) === body) writeGuarded(file, original ?? overridesBody([]), roots); // only our own write is undone (N19)
    return out(ctx, null, fresh.map((e) => `${e.id}: ${e[`message_${ctx.lang}`]}`), 3, null, fresh);
  }
  writeGuarded(userPath(ctx.env, 'journal'), `${lines.join('\n')}\n`, roots, { append: true });
  const ids = edits.map((e) => e.id).join(', ');
  return out(ctx, { ...data, changed: true, changeId: change, overrideId: edits[0].id }, [effect, `${change} applied (${ids}). Undo: aipex undo ${change}`]);
  }
}

function newOverride(ctx, { set = {}, freeze = null, allow = null, until, op }) {
  const t = parseUntil(until, ctx.now);
  if (!(t > ctx.now)) throw new Fail('EXPIRES_BAD', until);
  const expiresAt = new Date(t).toISOString();
  const id = nextOverrideId(ctx, overridesFile(ctx).list);
  const why = ctx.o.why || '';
  const record = {
    id, workspace: scopeName(ctx), set, freeze: freeze && { rungs: [], classes: [], harnesses: [], ...freeze }, allow,
    createdAt: new Date(ctx.now).toISOString(), expiresAt, why, createdBy: ctx.o.via === 'skill' ? 'ai' : 'human', approvedBy: 'none-needed',
  };
  // the token binds the order and the words of --expires, not the clock of this run
  return writeOverrides(ctx, { edits: [{ id, to: record }], op: [...op, until], why, expiresAt });
}

// ---- commands

const parseValue = (s) => { try { return JSON.parse(s); } catch { return s; } };
const asList = (v) => (Array.isArray(v) ? v.map(String) : String(v).split(',').map((x) => x.trim()).filter(Boolean));

function setCmd(ctx, [key, raw]) {
  if (key === undefined || raw === undefined) throw new Fail('USAGE');
  const { o } = ctx;
  if (o.via === 'skill' && !o.why) throw new Fail('WHY_REQUIRED');
  const value = parseValue(raw);
  if (hasSecret([key, value, o.why])) throw new Fail('SECRET_IN_CONFIG', key);
  const layer = o.layer || (o.expires ? 'session' : 'user');
  if (layer === 'default') throw new Fail('LAYER_NOT_ALLOWED', key);
  if (o.expires && layer !== 'session') throw new Fail('LAYER_NOT_ALLOWED', key); // temporary means a session override, never a file edit
  const op = ['set', key, value, layer, o.kinds || null];
  const frozen = /^freeze\.(rungs|classes|harnesses)$/.exec(key);
  if (frozen || key === 'allow') {
    if (!o.expires) throw new Fail('EXPIRES_REQUIRED', key);
    if (frozen) return newOverride(ctx, { freeze: { [frozen[1]]: asList(value) }, until: o.expires, op });
    if (typeof value !== 'string' || !GATE.test(value)) throw new Fail('CONFIG_INVALID');
    return newOverride(ctx, { allow: { target: value, kinds: o.kinds ? asList(o.kinds) : [] }, until: o.expires, op });
  }
  refuseKey(key);
  const spec = specFor(key);
  if (!spec.layers.includes(layer)) throw new Fail('LAYER_NOT_ALLOWED', key);
  if (layer === 'session') {
    if (!o.expires) throw new Fail('EXPIRES_REQUIRED', key);
    return newOverride(ctx, { set: { [key]: value }, until: o.expires, op });
  }
  return writeLayer(ctx, { layer, edits: [{ key, to: value }], op, why: o.why || 'config set' });
}

function explainCmd(ctx, [key]) {
  if (!key) throw new Fail('USAGE');
  const spec = specFor(key) || KEY_PATTERNS().includes(key) && keySpec(key.replaceAll('*', 'free'));
  if (!spec) throw new Fail('UNKNOWN_KEY', key, { suggest: suggest(key) });
  const [risk, en, pt, es] = KEY_DOCS[spec.key];
  const none = Object.fromEntries(['policy', 'config', 'accounts', 'plans', 'overrides'].map((n) => [userPath(ctx.env, n), null]));
  const def = flatEffective(load(ctx, { overlay: none }).effective);
  const r = loadEffectiveConfig({ workspace: ctx.workspace, env: ctx.env, now: ctx.now });
  const now = r.ok ? flatEffective(r.effective) : new Map();
  const under = (m) => {
    if (m.has(key)) return m.get(key);
    const some = [...m].filter(([k]) => k.startsWith(`${key}.`));
    return some.length ? Object.fromEntries(some.map(([k, v]) => [k.slice(key.length + 1), v])) : null;
  };
  const p = r.ok ? r.effective.provenance[key] : null;
  const allowed = spec.t === 'enum' ? spec.values.join(' | ') : spec.t === 'int' || spec.t === 'num' ? `${spec.t === 'int' ? 'integer' : 'number'} ${spec.min ?? ''}..${spec.max ?? ''}`
    : spec.t === 'bool' ? 'true | false' : spec.t === 'arr' ? `list${spec.values ? ` of ${spec.values.join(' | ')}` : spec.gate ? ' of <harness or *>:<class or bucket>' : ''}` : spec.t === 'brakes' ? 'list of brakes' : 'text';
  const data = {
    key, description_en: en, description_pt: pt, description_es: es, risk, allowed, default: under(def), layers: spec.layers,
    current: under(now), source: p ? { layer: p.layer, file: p.file, env: p.env, overrideId: p.overrideId } : { layer: 'default' },
  };
  return out(ctx, data, [key, L(ctx.lang, en, pt, es), `${L(ctx.lang, 'values', 'valores', 'valores')}: ${allowed}`, `default: ${JSON.stringify(data.default)}`,
    `${L(ctx.lang, 'layers', 'camadas', 'capas')}: ${spec.layers.join(', ')}`, `${L(ctx.lang, 'current', 'atual', 'actual')}: ${JSON.stringify(data.current)} (${data.source.layer}${data.source.file ? ` ${data.source.file}` : ''})`]);
}

function historyCmd(ctx, rest) {
  if (rest.length) throw new Fail('USAGE');
  const { since, key, layer } = ctx.o;
  let from = -Infinity;
  if (since) {
    const m = /^(\d+)([mhd])$/.exec(since);
    from = m ? ctx.now - Number(m[1]) * UNIT[m[2]] : Date.parse(since);
    if (Number.isNaN(from)) throw new Fail('USAGE');
  }
  const list = readJournal(ctx).filter((e) => Date.parse(e.at) >= from && (!key || e.key === key) && (!layer || e.layer === layer));
  return out(ctx, { changes: list }, list.length ? list.map((e) => `${e.at}  ${e.change || e.id}  ${e.layer}  ${e.key}  ${JSON.stringify(e.from)} -> ${JSON.stringify(e.to)}  ${e.actor?.kind}${e.revertOf ? `  (reverts ${e.revertOf})` : ''}${e.why ? `  "${e.why}"` : ''}`) : ['No changes. / Nenhuma mudança.']);
}

const isAdj = (e) => e.key.startsWith('adjustments.');
/** An adjustment entry is ours only for this workspace id AND real folder, the same binding the approvals use (013 §3.6). */
const ownAdj = (ctx, e) => !!ctx.workspace && e.workspace === workspaceId(ctx.workspace) && e.root === rootOf(ctx.workspace);

/** The adjustment folder must still be the workspace's own real `.aipex` and the file a plain file or absent; rechecked right before writing (QA-UNDO-r1 N4). */
function adjScope(ws, file, key) {
  let st = null;
  try { st = fs.lstatSync(file); } catch { /* absent file: an undone remove restores it */ }
  let real = false;
  try { real = fs.realpathSync(stateDir(ws)) === path.join(rootOf(ws), path.basename(stateDir(ws))); } catch { /* no state folder */ }
  if ((st && (st.isSymbolicLink() || !st.isFile())) || !real) throw new Fail('ADJ_UNDO_SCOPE', key);
  return st !== null;
}

/** 012 §3 undo of an adjustment: revert one item line from the journal's `from`, only if the line is still the journal's `to`. It never grants an approval: it revokes it (QA-UNDO-r1 B1, N2). */
function undoAdjust(ctx, id, entries, why) {
  const adj = entries.filter((x) => x.via === 'adjust');
  const e = adj.find((x) => x.layer === 'workspace') || adj[0]; // a team change also echoes in the user journal
  if (!e || adj.some((x) => x.key !== e.key)) throw new Fail('ADJ_UNDO_SCOPE', id);
  const itemId = e.key.slice(12);
  const name = e.file === 'adjustments.md' ? 'adjustments' : e.file === 'adjustments.local.md' ? 'adjustmentsLocal' : null; // positive list, never a path from the journal
  if (!name || !/^adj-\d+$/.test(itemId) || !ownAdj(ctx, e) || e.layer !== (name === 'adjustments' ? 'workspace' : 'user')) throw new Fail('ADJ_UNDO_SCOPE', e.key);
  if (e.layer === 'user' && (FROM_TEAM.has(e) || entries.some((x) => x.layer === 'user' && FROM_TEAM.has(x)))) throw new Fail('ADJ_UNDO_SCOPE', e.key); // the committed team journal cannot speak for the local file
  if (e.from === e.to) throw new Fail('ADJ_UNDO_APPROVE', e.key);
  const ws = ctx.workspace; const file = wsPath(ws, name);
  const existed = adjScope(ws, file, e.key);
  const raw = readText(file) ?? '';
  const parsed = parseFile(raw);
  const item = parsed.items.find((x) => x.id === itemId);
  if (parsed.errors.length || (item ? renderItem(item) : null) !== e.to) throw new Fail('ADJ_UNDO_CHANGED', e.key);
  let back = null;
  if (e.from !== null) {
    const p = typeof e.from === 'string' ? parseFile(e.from) : null;
    if (!p || p.errors.length || p.items.length !== 1 || p.items[0].id !== itemId || renderItem(p.items[0]) !== e.from) throw new Fail('ADJ_UNDO_SCOPE', e.key);
    back = p.items[0];
  }
  const rest = parsed.items.filter((x) => x.id !== itemId);
  const items = back ? (item ? parsed.items.map((x) => (x.id === itemId ? back : x)) : [...rest, back]) : rest;
  const body = renderFile(raw, items);
  if (parseFile(body).errors.length) throw new Fail('ADJ_UNDO_CHANGED', e.key);
  if (back && back.state === 'active') { // the same budget `adjust add|resume` keeps, over the team and local files together
    const other = parseFile(readText(wsPath(ws, name === 'adjustments' ? 'adjustmentsLocal' : 'adjustments')) ?? '').items;
    const after = name === 'adjustments' ? effective(other, items, ctx.now) : effective(items, other, ctx.now);
    if (after.active.length > MAX_ACTIVE || injection(after).omitted > 0) throw new Fail('ADJ_BUDGET', e.key);
  }
  const team = e.layer === 'workspace';
  const summary = `undo ${id}: ${e.key} (${team ? 'team' : 'local'}): ${e.to ?? '(absent)'} -> ${e.from ?? '(removed)'}`;
  const data = { changed: false, changeId: null, key: e.key, file: e.file, from: e.to, to: e.from };
  const g = gate(ctx, { op: ['undo', id], bind: `adjust-undo:${sha(raw)}`, need: team, judged: { raisesSpend: false, raisesPermissiveness: false }, data, summary, scope: ws });
  if ('done' in g) return g.done;
  if (sha(readText(file) ?? '') !== sha(raw)) throw new Fail('CONFIG_CONCURRENT');
  adjScope(ws, file, e.key); // the folder may have been swapped while the human answered
  const changeId = `adj-undo-${sha(JSON.stringify([id, e.key, body])).slice(0, 12)}`;
  const entry = { schema: 'aipex/journal/1', id: `${changeId}-1`, change: changeId, at: new Date(ctx.now).toISOString(), layer: e.layer, key: e.key, file: e.file, workspace: e.workspace, root: e.root, from: e.to, to: e.from, actor: actorOf(ctx), why, via: 'undo', approvedBy: g.approvedBy, approval: null, raisesSpend: false, raisesPermissiveness: false, expiresAt: null, revertOf: id };
  // file first, then the journals; a journal failure puts the file back, so no half-undo is left behind (QA-UNDO-r1 N3).
  // `approval: null` in the USER journal revokes any earlier yes: the restored line waits for `aipex adjust approve`.
  try {
    writeGuarded(file, body, [stateDir(ws)]);
    const logs = []; // [path, roots, text before]: each journal is put back if a later write fails (QA-UNDO-r2 R2-1)
    const append = (jp, line, roots) => { logs.push([jp, roots, readText(jp)]); writeGuarded(jp, `${JSON.stringify(line)}\n`, roots, { append: true }); };
    try {
      if (team) append(userPath(ctx.env, 'journal'), { ...entry, id: `${changeId}-u1`, layer: 'user' }, [userDir(ctx.env)]); // the team journal goes last
      append(team ? wsPath(ws, 'journal') : userPath(ctx.env, 'journal'), entry, [team ? stateDir(ws) : userDir(ctx.env)]);
    } catch (err) {
      for (const [jp, roots, was] of logs.reverse()) { try { if (was === null) removeGuarded(jp, roots); else writeGuarded(jp, was, roots); } catch { /* best effort */ } }
      if (existed) writeGuarded(file, raw, [stateDir(ws)]); else removeGuarded(file, [stateDir(ws)]);
      throw err;
    }
  } catch { throw new Fail('ADJ_UNDO_WRITE', e.key); }
  return out(ctx, { ...data, changed: true, changeId }, [summary, `${changeId} applied (${e.file}). A restored or edited item waits for your yes: aipex adjust approve ${itemId}`]);
}

const ACCT_KEY_RE = /^accounts\[(sha256:[0-9a-f]+)\]\.([a-zA-Z0-9_]+)$/;
const APPROVER_KEY_RE = /^approvers\.([a-z0-9-]+)$/;
const CAT_KEY_RE = /^catalog\.rungs\.(.+)$/;
const isAccountEntry = (e) => ACCT_KEY_RE.test(e.key) || APPROVER_KEY_RE.test(e.key);
const isCatalogEntry = (e) => CAT_KEY_RE.test(e.key);
const acctIdOf = (k) => ACCT_KEY_RE.exec(k)?.[1] || null;
const PAID_BILLINGS = new Set(['subscription', 'api-personal', 'api-company']);

function undoAccount(ctx, id, entries, why) {
  const other = entries.filter((e) => !isAccountEntry(e));
  const bad = other.find((e) => e.key === 'policy.pause' || !specFor(e.key));
  if (bad) throw new Fail(bad.key === 'policy.pause' ? 'PAUSE_KEY' : 'UNDO_UNSUPPORTED', bad.key);
  const files = readUserFiles(ctx.env);
  if (files.accounts.bad) throw new Fail('FILE_UNREADABLE', 'accounts.json');
  if (other.length && (files.policy.bad || files.config.bad)) throw new Fail('FILE_UNREADABLE', files.policy.bad ? 'policy.json' : 'config.json');
  const nextAccounts = clone(files.accounts.obj);
  const list = Array.isArray(nextAccounts.accounts) ? nextAccounts.accounts : [];
  const removed = new Set();
  for (const e of entries) {
    const am = ACCT_KEY_RE.exec(e.key);
    if (am) {
      const [, aid, field] = am;
      if (field === 'harness' && e.from === null) { removed.add(aid); continue; }
      let idx = list.findIndex((a) => a && a.id === aid);
      if (idx < 0 && e.from !== null) { list.push({ id: aid }); idx = list.length - 1; }
      if (idx >= 0) {
        if (e.from === null) delete list[idx][field];
        else list[idx][field] = clone(e.from);
      }
      continue;
    }
    const pm = APPROVER_KEY_RE.exec(e.key);
    if (pm) {
      const name = pm[1];
      nextAccounts.approvers ||= {};
      if (e.from === null) delete nextAccounts.approvers[name];
      else nextAccounts.approvers[name] = clone(e.from);
      if (!Object.keys(nextAccounts.approvers).length) delete nextAccounts.approvers;
    }
  }
  nextAccounts.accounts = list.filter((a) => a && !removed.has(a.id));
  const writeFiles = { accounts: nextAccounts };
  const writeBefore = { accounts: files.accounts.hash };
  let raisesSpend = entries.some((e) => {
    const am = ACCT_KEY_RE.exec(e.key);
    if (!am) return false;
    const [, , field] = am;
    if (field === 'billing' && PAID_BILLINGS.has(e.from)) return true;
    if (field === 'hardLimit') {
      if (e.from === null && e.to !== null) return true;
      if (isObj(e.from) && isObj(e.to) && (e.from.amount > e.to.amount || (e.from.per === 'month' && e.to.per === 'day'))) return true;
    }
    return false;
  });
  let raisesPermissiveness = false;
  if (other.length) {
    const layerFiles = readFiles(ctx, 'user');
    for (const e of other) {
      const { file, path: p } = place(e.key);
      setAt(layerFiles[file].next, p, e.from === null ? undefined : clone(e.from));
      layerFiles[file].changed = true;
    }
    for (const n of ['policy', 'config']) if (layerFiles[n].changed) { writeFiles[n] = layerFiles[n].next; writeBefore[n] = layerFiles[n].hash; }
    const noOverrides = { [userPath(ctx.env, 'overrides')]: null };
    const overlay = Object.fromEntries(Object.entries(layerFiles).filter(([, f]) => f.changed).map(([n, f]) => [f.file, fileBody(n, f.next)]));
    const before = load(ctx, { workspace: null, overlay: noOverrides });
    const after = load(ctx, { workspace: null, overlay: { ...noOverrides, ...overlay } });
    if (before.effective && after.effective) {
      const judged = judge(compare(before.effective, after.effective));
      raisesSpend = raisesSpend || judged.raisesSpend;
      raisesPermissiveness = judged.raisesPermissiveness;
    }
  }
  const touchesFact = entries.some((e) => /^(accounts\[[^\]]+\]\.(billing|plan|pool|payer|approver|hardLimit|harness)|approvers\.)/.test(e.key));
  const need = ctx.forceYes || raisesSpend || raisesPermissiveness || touchesFact;
  const diff = entries.map((e) => ({ layer: 'user', key: e.key, from: clone(e.to), to: clone(e.from) }));
  const summary = `undo ${id}: ${diff.map((d) => `${d.key} ${JSON.stringify(d.from)} -> ${JSON.stringify(d.to)}`).join('; ')}`;
  const data = { changed: false, changeId: null, diff, raisesSpend, raisesPermissiveness };
  const g = gate(ctx, { op: ['undo', id], bind: JSON.stringify(writeBefore), need, judged: { raisesSpend, raisesPermissiveness }, data, summary, scope: null });
  if ('done' in g) return g.done;
  const changes = entries.map((e) => ({
    file: isAccountEntry(e) ? 'accounts' : place(e.key).file,
    key: e.key,
    from: clone(e.to),
    to: clone(e.from),
    raisesSpend,
    raisesPermissiveness,
  }));
  const w = applyChange({ env: ctx.env, workspace: ctx.workspace, layer: 'user', files: writeFiles, before: writeBefore, changes, via: 'undo', why, actor: actorOf(ctx), approvedBy: g.approvedBy, revertOf: id, now: ctx.now, tolerateExisting: true });
  if (!w.ok) throw new Fail(w.id);
  return out(ctx, { ...data, changed: true, changeId: w.id }, [summary, `${w.id} applied. Undo: aipex undo ${w.id}`]);
}

function undoCatalog(ctx, id, entries, why) {
  const bad = entries.find((e) => !isCatalogEntry(e));
  if (bad) throw new Fail('UNDO_UNSUPPORTED', bad.key);
  const files = readUserFiles(ctx.env);
  if (files.catalog.bad) throw new Fail('FILE_UNREADABLE', 'catalog.json');
  const next = clone(files.catalog.obj);
  const rungs = new Map((Array.isArray(next.rungs) ? next.rungs : []).map((r) => [r.id, r]));
  for (const e of entries) {
    const rungId = CAT_KEY_RE.exec(e.key)[1];
    if (e.from === null) rungs.delete(rungId);
    else rungs.set(rungId, clone(e.from));
  }
  next.rungs = [...rungs.values()];
  const shipped = shippedCatalog();
  const v = validateCatalog(mergeCatalog(shipped, { schema: 'aipex/catalog/1', ...next }));
  if (v.errors.length) throw new Fail('CONFIG_INVALID');
  const raisesSpend = entries.some((e) => {
    const rungId = CAT_KEY_RE.exec(e.key)[1];
    if (e.from === null) return shipped.rungs.some((r) => r.id === rungId);
    return e.to === null || e.from.model !== e.to.model || (e.from.class ?? null) !== (e.to.class ?? null) || e.from.gate !== e.to.gate || (!!e.to.retired && !e.from.retired);
  });
  const need = ctx.forceYes || raisesSpend;
  const diff = entries.map((e) => ({ layer: 'user', key: e.key, from: clone(e.to), to: clone(e.from) }));
  const summary = `undo ${id}: ${diff.map((d) => `${d.key} ${JSON.stringify(d.from)} -> ${JSON.stringify(d.to)}`).join('; ')}`;
  const data = { changed: false, changeId: null, diff, raisesSpend, raisesPermissiveness: false };
  const g = gate(ctx, { op: ['undo', id], bind: JSON.stringify({ catalog: files.catalog.hash }), need, judged: { raisesSpend, raisesPermissiveness: false }, data, summary, scope: null });
  if ('done' in g) return g.done;
  const changes = entries.map((e) => ({ file: 'catalog', key: e.key, from: clone(e.to), to: clone(e.from), raisesSpend }));
  const w = applyChange({ env: ctx.env, workspace: ctx.workspace, layer: 'user', files: { catalog: next }, before: { catalog: files.catalog.hash }, changes, via: 'undo', why, actor: actorOf(ctx), approvedBy: g.approvedBy, revertOf: id, now: ctx.now, tolerateExisting: true });
  if (!w.ok) throw new Fail(w.id);
  return out(ctx, { ...data, changed: true, changeId: w.id }, [summary, `${w.id} applied. Undo: aipex undo ${w.id}`]);
}

function undoCmd(ctx, [wanted, ...extra]) {
  if (extra.length) throw new Fail('USAGE');
  const journal = readJournal(ctx);
  const group = (e) => e.change || e.id;
  const reverted = new Set(journal.map((e) => e.revertOf).filter(Boolean));
  const open = journal.filter((e) => !e.revertOf && !reverted.has(group(e)) && e.via !== 'expiry' && !['expiry', 'migration'].includes(e.actor?.kind));
  // without an id: the last change that is this workspace's (overrides of another workspace are not ours to undo)
  const mine = open.filter((e) => (isAdj(e) ? ownAdj(ctx, e) && e.from !== e.to && !(e.layer === 'user' && FROM_TEAM.has(e)) : e.layer !== 'session' || inScope(ctx, (e.to || e.from)?.workspace)));
  const id = wanted || (mine.length ? group(mine.at(-1)) : null);
  const entries = open.filter((e) => group(e) === id);
  if (!entries.length) throw new Fail('UNKNOWN_CHANGE', id || 'last');
  if (isAdj(entries[0])) return undoAdjust(ctx, id, entries, ctx.o.why || `undo ${id}`);
  if (isResetAllEntry(entries[0])) return undoResetAll(ctx, id, entries[0], ctx.o.why || `undo ${id}`);
  const touchedAccts = new Set(entries.map((e) => acctIdOf(e.key)).filter(Boolean));
  const later = open.slice(open.indexOf(entries.at(-1)) + 1).filter((e) => entries.some((x) => x.key === e.key) || (touchedAccts.size > 0 && touchedAccts.has(acctIdOf(e.key))));
  if (later.length) {
    ctx.warnings.push({ id: 'UNDO_CONFLICT', message: `${later.map((e) => `${group(e)} (${e.key})`).join(', ')} changed the same key later; undoing overwrites it. / A mesma chave mudou depois; desfazer sobrescreve.` });
    ctx.forceYes = true;
    if (!ctx.o.json) ctx.log(ctx.warnings.at(-1).message);
  }
  const why = ctx.o.why || `undo ${id}`;
  if (entries.some(isAccountEntry)) return undoAccount(ctx, id, entries, why);
  if (entries.some(isCatalogEntry)) return undoCatalog(ctx, id, entries, why);
  const op = ['undo', id];
  const { layer } = entries[0];
  if (layer === 'session') {
    const edits = entries.map((e) => ({ id: e.key.replace(/^overrides\./, ''), to: e.from && Date.parse(e.from.expiresAt) > ctx.now ? e.from : null }));
    return writeOverrides(ctx, { edits, op, why, revertOf: id });
  }
  const bad = entries.find((e) => e.key === 'policy.pause' || !specFor(e.key));
  if (bad) throw new Fail(bad.key === 'policy.pause' ? 'PAUSE_KEY' : 'UNDO_UNSUPPORTED', bad.key);
  return writeLayer(ctx, { layer, edits: entries.map((e) => ({ key: e.key, to: e.from === null ? undefined : e.from })), op, why, revertOf: id });
}

// ---- profiles

const NAME = /^[a-z0-9][a-z0-9-]*$/;
const presetFile = (ctx, name) => path.join(userPath(ctx.env, 'presets'), `${name}.json`);
const SECTIONS = ['policy', 'limits', 'agentistics', 'cortex', 'reports'];

function userPresets(ctx) {
  let names = [];
  try { names = fs.readdirSync(userPath(ctx.env, 'presets')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)); } catch {}
  return names.filter((n) => NAME.test(n) && !PROFILES.includes(n)).sort();
}

/** A profile as `key -> value`: a built-in sets only `policy.profile`; a preset adds its own keys over `custom`. */
function profileKeys(ctx, name) {
  if (PROFILES.includes(name)) return { extends: name, keys: new Map([['policy.profile', name]]) };
  if (!NAME.test(name) || !userPresets(ctx).includes(name)) throw new Fail('UNKNOWN_PROFILE', name);
  let j;
  try { j = JSON.parse(readText(presetFile(ctx, name))); } catch { throw new Fail('FILE_UNREADABLE', `presets/${name}.json`); }
  const base = PROFILES.includes(j.extends) ? j.extends : 'balanced';
  const keys = new Map([['policy.profile', base]]);
  for (const s of SECTIONS) if (isObj(j[s])) for (const [k, v] of flat(j[s], s, new Map())) keys.set(k, v);
  return { extends: base, keys };
}

const effectOf = (ctx, name) => {
  const [, en, pt, es] = KEY_DOCS['policy.profile'];
  const text = L(ctx.lang, en, pt, es);
  const parts = text.slice(text.indexOf(':') + 2).replace(/\.$/, '').split(', ');
  return parts.find((p) => p.startsWith(`${name} `)) || text;
};

function profileCmd(ctx, [sub, a, b, ...extra]) {
  if (extra.length) throw new Fail('USAGE');
  const current = () => { const r = loadEffectiveConfig({ workspace: ctx.workspace, env: ctx.env, now: ctx.now }); if (!r.ok) throw new Fail('CONFIG_INVALID'); return r.effective; };
  if (sub === 'list' && !a) {
    const now = current().policy.profile;
    const list = [...PROFILES.map((name) => ({ name, builtIn: true, effect: effectOf(ctx, name), current: name === now })),
      ...userPresets(ctx).map((name) => { const p = profileKeys(ctx, name); return { name, builtIn: false, effect: `extends ${p.extends}, ${p.keys.size - 1} keys`, current: false }; })];
    return out(ctx, { profiles: list }, list.map((p) => `${p.current ? '*' : ' '} ${p.name}  ${p.effect}`));
  }
  if (sub === 'use' && a && !b) {
    const p = profileKeys(ctx, a);
    const edits = [...p.keys];
    if (!PROFILES.includes(a)) edits[0] = ['policy.profile', 'custom'];
    if (hasSecret(edits)) throw new Fail('SECRET_IN_CONFIG', a);
    const layer = ctx.o.layer || (ctx.o.until ? 'session' : 'user');
    if (!['user', 'workspace', 'session'].includes(layer) || (ctx.o.until && layer !== 'session')) throw new Fail('LAYER_NOT_ALLOWED', 'policy.profile');
    for (const [key] of edits) { refuseKey(key); if (!specFor(key).layers.includes(layer)) throw new Fail('LAYER_NOT_ALLOWED', key); }
    const op = ['profile', a, layer, edits];
    if (layer === 'session') {
      if (!ctx.o.until) throw new Fail('EXPIRES_REQUIRED', 'profile use');
      return newOverride(ctx, { set: Object.fromEntries(edits), until: ctx.o.until, op });
    }
    return writeLayer(ctx, { layer, edits: edits.map(([key, to]) => ({ key, to })), op, why: ctx.o.why || `profile use ${a}` });
  }
  if (sub === 'diff' && a) {
    const left = profileKeys(ctx, a).keys;
    const e = flatEffective(current());
    const right = b ? profileKeys(ctx, b).keys : null;
    const keys = [...new Set([...left.keys(), ...(right ? right.keys() : [])])];
    const base = (m, k) => (m && m.has(k) ? m.get(k) : right ? null : e.get(k) ?? null);
    const fields = keys.map((key) => {
      const x = base(left, key); const y = right ? base(right, key) : e.get(key) ?? null;
      const doc = docFor(key);
      return { key, a: x, b: y, effect: key === 'policy.profile' ? `${x ?? '-'}: ${x ? effectOf(ctx, x) : '-'} / ${y ?? '-'}: ${y ? effectOf(ctx, y) : '-'}` : doc ? L(ctx.lang, doc[1], doc[2], doc[3]) : key };
    }).filter((f) => !same(f.a, f.b));
    return out(ctx, { a, b: b || 'current', fields }, fields.length ? fields.map((f) => `${f.key}  ${JSON.stringify(f.a)} -> ${JSON.stringify(f.b)}  ${f.effect}`) : ['No difference. / Sem diferença.']);
  }
  if (sub === 'create' && a && !b) {
    const base = ctx.o.extends || 'balanced';
    if (!NAME.test(a) || !PROFILES.includes(base)) throw new Fail('USAGE');
    if (PROFILES.includes(a) || userPresets(ctx).includes(a)) throw new Fail('PROFILE_EXISTS', a);
    const file = presetFile(ctx, a);
    const data = { name: a, extends: base, file: `${userDisplay('presets')}/${a}.json`, changed: !ctx.o.dryRun };
    if (!ctx.o.dryRun) writeGuarded(file, `${JSON.stringify({ schema: 'aipex/preset/1', version: 1, name: a, extends: base, policy: {} }, null, 2)}\n`, [userDir(ctx.env)], { exclusive: true });
    return out(ctx, data, [`${file} (extends ${base}); add your overrides under "policy". / Acrescente as suas mudanças em "policy".`]);
  }
  throw new Fail('USAGE');
}

// ---- export (012 §4.3: every personal fact stripped)

const WORD = /^[A-Za-z0-9*][\w.:*-]{0,63}$/;
/** Team preset: the profile and the tighten-only limits of the user policy, nothing personal and no free text. */
function exportCmd(ctx, rest) {
  if (rest.length) throw new Fail('USAGE');
  const name = ctx.o.presetName || 'team';
  if (!NAME.test(name)) throw new Fail('USAGE');
  const files = readFiles(ctx, 'user');
  const preset = { schema: 'aipex/preset/1', version: 1, name };
  const safe = (v) => !hasSecret(v) && (typeof v !== 'string' || WORD.test(v));
  const leaves = new Map([...flat(files.policy.obj, 'policy', new Map()), ...flat(files.config.obj, '', new Map())]);
  for (let [key, v] of leaves) {
    const spec = specFor(key);
    if (!spec || !spec.layers.includes('workspace') || !(spec.tighten || spec.union || key === 'policy.profile' || key === 'policy.brakes')) continue;
    if (!key.split('.').every((s) => WORD.test(s)) || (key === 'agentistics.mode' && v !== 'off')) continue;
    if (key === 'policy.brakes') {
      if (!Array.isArray(v)) continue;
      v = v.filter(isObj).map((b) => Object.fromEntries(['window', 'blocked', 'action', 'pace', 'reserveUnits', 'atPct', 'maxFronts'].filter((f) => f in b && safe(b[f])).map((f) => [f, b[f]])));
    } else if (Array.isArray(v)) v = v.filter(safe);
    else if (!safe(v)) continue;
    setAt(preset, key.split('.'), v);
  }
  const text = `${JSON.stringify(preset, null, 2)}\n`;
  if (!ctx.o.out) { ctx.log(ctx.o.json ? JSON.stringify({ ok: true, command: ctx.command, schemaVersion: 1, data: { preset, file: null }, warnings: [], errors: [], needsApproval: null }, null, 2) : text.trimEnd()); return 0; }
  const file = path.resolve(ctx.o.out);
  if (fs.existsSync(file)) throw new Fail('PROFILE_EXISTS', ctx.o.out);
  writeGuarded(file, text, [path.dirname(file)], { exclusive: true });
  return out(ctx, { preset, file }, [file]);
}

function overridesCmd(ctx, [sub, id, dur, ...extra]) {
  if (extra.length) throw new Fail('USAGE');
  const list = live(ctx, overridesFile(ctx).list);
  if (sub === 'list' && !id) {
    return out(ctx, { overrides: list }, list.length ? list.map((o) => `${o.id}  ${JSON.stringify({ ...o.set, ...(o.freeze ? { freeze: o.freeze } : {}), ...(o.allow ? { allow: o.allow } : {}) })}  until ${o.expiresAt}${o.workspace ? `  workspace ${o.workspace}` : ''}  "${o.why || ''}"`) : ['No active overrides. / Nenhuma sobreposição ativa.']);
  }
  if (!(sub === 'cancel' && id && !dur) && !(sub === 'extend' && id && dur)) throw new Fail('USAGE');
  const cur = list.find((o) => o.id === id);
  if (!cur) throw new Fail('UNKNOWN_OVERRIDE', id);
  const why = ctx.o.why || `override ${sub}`;
  if (sub === 'cancel') return writeOverrides(ctx, { edits: [{ id, to: null }], op: ['cancel', id], why });
  const m = /^(\d+)([mhd])$/.exec(dur);
  if (!m || !Number(m[1])) throw new Fail('EXPIRES_BAD', dur);
  const expiresAt = new Date(Date.parse(cur.expiresAt) + Number(m[1]) * UNIT[m[2]]).toISOString();
  return writeOverrides(ctx, { edits: [{ id, to: { ...cur, expiresAt } }], op: ['extend', id, dur], why, expiresAt, forceRaise: overrideRaises(ctx, cur) });
}

// ---- get, unset, reset, import, validate, migrate (012 §2, §7.3). Every write below is writeLayer: the one gate.

function getCmd(ctx, [key, ...extra]) {
  if (!key || extra.length) throw new Fail('USAGE');
  const r = loadEffectiveConfig({ workspace: ctx.workspace, env: ctx.env, now: ctx.now });
  if (!r.ok) throw new Fail('CONFIG_INVALID');
  const m = flatEffective(r.effective);
  const some = [...m].filter(([k]) => k.startsWith(`${key}.`));
  if (!m.has(key) && !some.length) throw new Fail('UNKNOWN_KEY', key, { suggest: suggest(key) });
  const value = m.has(key) ? m.get(key) : Object.fromEntries(some.map(([k, v]) => [k.slice(key.length + 1), v]));
  const p = r.effective.provenance[key];
  const source = p ? { layer: p.layer, file: p.file, env: p.env, overrideId: p.overrideId, overrode: p.overrode } : { layer: 'default' };
  return out(ctx, { key, value, source }, [`${JSON.stringify(value)}${ctx.o.source ? `  ${source.layer}${source.file ? ` ${source.file}` : ''}${p?.overrode?.length ? `  overrides: ${p.overrode.map((x) => `${x.layer}=${JSON.stringify(x.value)}`).join(', ')}` : ''}` : ''}`]);
}

const fileLayer = (ctx) => {
  const layer = ctx.o.layer || 'user';
  if (!['user', 'workspace'].includes(layer)) throw new Fail('LAYER_NOT_ALLOWED', layer);
  return layer;
};

function unsetCmd(ctx, [key, ...extra]) {
  if (!key || extra.length) throw new Fail('USAGE');
  refuseKey(key);
  const layer = fileLayer(ctx);
  if (!specFor(key).layers.includes(layer)) throw new Fail('LAYER_NOT_ALLOWED', key);
  return writeLayer(ctx, { layer, edits: [{ key, to: undefined }], op: ['unset', key, layer], why: ctx.o.why || 'config unset' });
}

const globRe = (g) => new RegExp(`^${g.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
const fileLeaves = (files) => new Map([...flat(files.policy.obj, 'policy', new Map()), ...flat(files.config.obj, '', new Map())]);

function resetAllState(ctx) {
  if (ctx.o.keys || ctx.o.layer) throw new Fail('USAGE');
  const uDir = userDir(ctx.env);
  const wDir = ctx.workspace ? stateDir(ctx.workspace) : null;
  const noFollow = (p, label) => {
    let st;
    try { st = fs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT') return null; throw new Fail('FILE_UNREADABLE', label); }
    if (st.isSymbolicLink()) throw new Fail('FILE_UNREADABLE', label);
    return st;
  };
  noFollow(uDir, 'user');
  noFollow(path.join(uDir, 'state'), 'state');
  if (wDir) noFollow(wDir, 'workspace');

  const layerPlan = [];
  for (const layer of ['user', ...(ctx.workspace ? ['workspace'] : [])]) {
    const files = readFiles(ctx, layer);
    for (const n of ['policy', 'config']) noFollow(files[n].file, `${layer}/${n}.json`);
    const edits = [...fileLeaves(files).keys()].filter((k) => k !== 'policy.pause' && specFor(k)).map((key) => ({ key, to: undefined }));
    const touched = new Set();
    for (const { key, to } of edits) {
      const { file, path: p } = place(key);
      const from = getAt(files[file].next, p);
      if (same(from, to)) continue;
      setAt(files[file].next, p, undefined);
      files[file].changed = true;
      touched.add(file);
    }
    if (touched.size) layerPlan.push({ layer, files, edits, touched });
  }

  // Every target as bytes (Buffer): the plan, the gate's bind, the snapshot and the recheck under the locks all read the same way.
  const reviewsDir = userPath(ctx.env, 'reviews');
  const collect = () => {
    const stateTargets = [];
    for (const row of ['overrides', 'limits', 'hints', 'approvals']) {
      const f = userPath(ctx.env, row);
      const st = noFollow(f, `state/${row}.json`);
      if (st) {
        if (!st.isFile()) throw new Fail('FILE_UNREADABLE', `state/${row}.json`);
        stateTargets.push({ rel: `state/${row}.json`, file: f, mode: st.mode & 0o7777, buf: readRegularIn(f, uDir, { raw: true }) });
      }
    }
    const revSt = noFollow(reviewsDir, 'state/reviews');
    let hasReviewsDir = false;
    if (revSt) {
      if (!revSt.isDirectory()) throw new Fail('FILE_UNREADABLE', 'state/reviews');
      hasReviewsDir = true;
      for (const name of fs.readdirSync(reviewsDir).sort()) {
        const f = path.join(reviewsDir, name);
        const st = noFollow(f, `state/reviews/${name}`);
        if (!st || !st.isFile()) throw new Fail('FILE_UNREADABLE', `state/reviews/${name}`);
        stateTargets.push({ rel: `state/reviews/${name}`, file: f, mode: st.mode & 0o7777, buf: readRegularIn(f, uDir, { raw: true }) });
      }
    }
    const layerFiles = [];
    for (const lp of layerPlan) {
      for (const n of lp.touched) {
        let buf = null;
        try { buf = fs.readFileSync(lp.files[n].file); } catch { /* absent */ }
        if (buf !== null) layerFiles.push({ rel: `${lp.layer}/${n}.json`, buf });
      }
    }
    return { stateTargets, hasReviewsDir, snapFiles: [...layerFiles, ...stateTargets] };
  };
  const planned = collect();
  const { stateTargets, hasReviewsDir } = planned;

  const diff = layerPlan.flatMap((lp) => lp.edits.filter((e) => lp.touched.has(place(e.key).file)).map((e) => ({ layer: lp.layer, key: e.key, from: getAt(lp.files[place(e.key).file].obj, place(e.key).path), to: null })));
  const removed = stateTargets.map((t) => t.rel);
  if (!diff.length && !removed.length && !hasReviewsDir) {
    return out(ctx, { changed: false, changeId: null, diff: [], removed: [] }, ['Already so; nothing to write. / Já está assim; nada a gravar.']);
  }

  const fileList = planned.snapFiles.map((s) => s.rel);

  const summary = `reset --all-state: ${diff.length} key(s), ${removed.length} state file(s) (${fileList.join(', ') || 'reviews/'})`;
  const data = { changed: false, changeId: null, diff, removed, files: fileList, raisesSpend: false, raisesPermissiveness: false };
  // The bind is the content hash of every target except `approvals.json`: issuing the token (dry run) and spending it (apply) both rewrite that file, so it cannot be part of what the token is tied to. Anything else that changes after the dry run voids the token.
  const g = gate(ctx, { op: ['reset', 'all-state'], bind: sha(JSON.stringify(planned.snapFiles.filter((f) => f.rel !== 'state/approvals.json').map((f) => [f.rel, crypto.createHash('sha256').update(f.buf).digest('hex')]))), need: true, judged: { raisesSpend: false, raisesPermissiveness: false }, data, summary, scope: null });
  if ('done' in g) return g.done;

  // The writers' own locks, always in the same (alphabetical) order. Under them every target is read again and must be
  // the very bytes the plan and the yes were about, or nothing is written (CONFIG_CONCURRENT).
  const userRoots = [uDir];
  const lockFiles = ['overrides', 'approvals'].map((row) => `${userPath(ctx.env, row)}.lock`).sort();
  const releases = [];
  try {
    const relConfig = acquireConfigLock(ctx.env); // the common lock first, held to the end (R2-N5)
    if (!relConfig) throw new Fail('RESET_BUSY');
    releases.push(relConfig);
    for (const lf of lockFiles) {
      const rel = acquireLock(lf, userRoots);
      if (!rel) throw new Fail('RESET_BUSY');
      releases.push(rel);
    }
    const now = collect();
    // approvals.json is left out of the comparison: the gate itself just spent the token in it. It is snapshotted and removed as it is now.
    const keyed = (c) => new Map(c.snapFiles.filter((s) => s.rel !== 'state/approvals.json').map((s) => [s.rel, s.buf]));
    const was = keyed(planned);
    const is = keyed(now);
    if (was.size !== is.size || [...was].some(([rel, buf]) => !is.has(rel) || !buf.equals(is.get(rel))) || now.hasReviewsDir !== hasReviewsDir) throw new Fail('RESET_CONCURRENT');

    const finalFiles = now.snapFiles.map((s) => s.rel);
    const id = newChangeId(ctx.now);
    const snapDir = path.join(userPath(ctx.env, 'snapshots'), id);
    // The snapshot copy keeps the source's mode (approvals.json is 0600).
    for (const sf of now.snapFiles) writeGuarded(path.join(snapDir, sf.rel), sf.buf, userRoots, { mode: sf.mode });

    // Remove the state targets by an atomic rename into the snapshot's `.moved/`, then compare what moved with the bytes read under the locks:
    // a writer without a lock that got in after the recheck either lands before the rename (seen here) or after it (a new file that survives).
    const movedRoot = path.join(snapDir, '.moved');
    const moves = [...now.stateTargets.filter((t) => !t.rel.startsWith('state/reviews/')).map((t) => [t.file, path.join(movedRoot, t.rel)]), ...(now.hasReviewsDir ? [[reviewsDir, path.join(movedRoot, 'state', 'reviews')]] : [])];
    const done = [];
    const undoMoves = () => {
      let all = true;
      for (const [from, to] of done.reverse()) {
        try { restoreNoClobber(to, from, userRoots); } catch { all = false; }
      }
      if (all) { try { removeTreeGuarded(snapDir, userRoots); } catch { /* the leftover snapshot is harmless */ } }
      return all;
    };
    // Put everything back; if something cannot be, say where it is instead of claiming nothing was removed.
    const abort = (id2, key = '') => { throw (undoMoves() ? new Fail(id2, key) : new Fail('RESET_STRANDED', movedRoot)); };
    try {
      for (const [from, to] of moves) { renameGuarded(from, to, userRoots); done.push([from, to]); }
    } catch (e) { abort('RESET_MOVE_FAILED', e?.code || e?.id || e?.message); }
    const sameMoved = now.stateTargets.every((t) => {
      try { return readRegularIn(path.join(movedRoot, t.rel), movedRoot, { raw: true }).equals(t.buf); } catch { return false; }
    }) && (!now.hasReviewsDir || fs.readdirSync(path.join(movedRoot, 'state', 'reviews')).filter((n) => !now.stateTargets.some((t) => t.rel === `state/reviews/${n}`)).length === 0);
    if (!sameMoved) abort('RESET_CONCURRENT');

    const at = new Date(ctx.now).toISOString();
    const entry = {
      schema: 'aipex/journal/1', id: `${id}-1`, change: id, at, layer: 'user', key: 'state.*',
      from: { files: finalFiles }, to: null,
      actor: { kind: 'reset', label: 'cli' }, why: ctx.o.why || 'reset --all-state', via: 'reset',
      approvedBy: g.approvedBy, raisesSpend: false, raisesPermissiveness: false, expiresAt: null, revertOf: null,
      files: finalFiles, workspace: ctx.workspace || null,
    };
    const jf = userPath(ctx.env, 'journal');
    let jSize = 0;
    let jExisted = true;
    try { jSize = fs.statSync(jf).size; } catch { jExisted = false; /* no journal yet */ }
    try { writeGuarded(jf, `${JSON.stringify(entry)}\n`, userRoots, { append: true }); } catch (e) {
      // A partial append (ENOSPC) leaves a torn line: cut the journal back to its old size first.
      // With no journal before, the append created it: remove it rather than leave an empty file.
      try { if (fs.existsSync(jf)) { if (jExisted) truncateGuarded(jf, jSize, userRoots); else removeGuarded(jf, userRoots); } } catch { /* the next append starts a new line anyway */ }
      abort('RESET_JOURNAL_FAILED', e?.code || e?.id || e?.message);
    }

    for (const lp of layerPlan) {
      const roots = lp.layer === 'workspace' ? [uDir, wDir] : userRoots;
      for (const n of lp.touched) writeGuarded(lp.files[n].file, fileBody(n, lp.files[n].next), roots);
    }
    try { removeTreeGuarded(movedRoot, userRoots); } catch { /* the snapshot already has every byte */ }

    return out(ctx, { ...data, files: finalFiles, changed: true, changeId: id }, [summary, `${id} applied. Undo: aipex undo ${id}`]);
  } finally { for (const rel of releases.reverse()) { try { rel(); } catch { /* a failed release must not hide the real error */ } } }
}

const isResetAllEntry = (e) => e?.actor?.kind === 'reset' && e?.via === 'reset' && e?.key === 'state.*';

function undoResetAll(ctx, id, entry, why) {
  const files = Array.isArray(entry.files) ? entry.files : Array.isArray(entry.from?.files) ? entry.from.files : [];
  const uDir = userDir(ctx.env);
  const snapDir = path.join(uDir, 'state', 'snapshots', id);
  const needsWs = files.some((f) => f.startsWith('workspace/'));
  const ws = ctx.workspace || entry.workspace || null;
  if (needsWs && !ws) throw new Fail('NO_STATE_DIR');
  const wDir = ws ? stateDir(ws) : null;
  const targetFor = (rel) => {
    if (rel === 'user/policy.json') return { file: userPath(ctx.env, 'policy'), roots: [uDir] };
    if (rel === 'user/config.json') return { file: userPath(ctx.env, 'config'), roots: [uDir] };
    if (rel === 'workspace/policy.json') return { file: wsPath(ws, 'policy'), roots: [uDir, wDir] };
    if (rel === 'workspace/config.json') return { file: wsPath(ws, 'config'), roots: [uDir, wDir] };
    if (rel === 'state/overrides.json') return { file: userPath(ctx.env, 'overrides'), roots: [uDir] };
    if (rel === 'state/limits.json') return { file: userPath(ctx.env, 'limits'), roots: [uDir] };
    if (rel === 'state/hints.json') return { file: userPath(ctx.env, 'hints'), roots: [uDir] };
    if (rel === 'state/approvals.json') return { file: userPath(ctx.env, 'approvals'), roots: [uDir] };
    if (rel.startsWith('state/reviews/') && !rel.slice('state/reviews/'.length).includes('/') && !rel.includes('..')) {
      return { file: path.join(userPath(ctx.env, 'reviews'), rel.slice('state/reviews/'.length)), roots: [uDir] };
    }
    throw new Fail('UNDO_UNSUPPORTED', rel);
  };
  const restored = [];
  for (const rel of files) {
    const { file, roots } = targetFor(rel);
    let text;
    try { text = readRegularIn(path.join(snapDir, rel), snapDir, { raw: true }); } catch { throw new Fail('FILE_UNREADABLE', rel); }
    let mode; try { mode = fs.statSync(path.join(snapDir, rel)).mode & 0o7777; } catch { /* default */ }
    restored.push({ rel, file, roots, text, mode });
  }
  const summary = `undo ${id}: restore ${files.length} file(s) (${files.join(', ')})`;
  const data = { changed: false, changeId: null, restored: files, raisesSpend: false, raisesPermissiveness: false };
  const g = gate(ctx, { op: ['undo', id], bind: id, need: true, judged: { raisesSpend: false, raisesPermissiveness: false }, data, summary, scope: null });
  if ('done' in g) return g.done;

  // Same locks as the reset itself, same order (the common one first, then approvals and overrides), taken after the gate.
  const releases = [];
  const undoId = newChangeId(ctx.now);
  try {
    const relConfig = acquireConfigLock(ctx.env);
    if (!relConfig) throw new Fail('RESET_BUSY');
    releases.push(relConfig);
    for (const lf of ['overrides', 'approvals'].map((row) => `${userPath(ctx.env, row)}.lock`).sort()) {
      const rel = acquireLock(lf, [uDir]);
      if (!rel) throw new Fail('RESET_BUSY');
      releases.push(rel);
    }
    for (const r of restored) writeGuarded(r.file, r.text, r.roots, { mode: r.mode });
    const at = new Date(ctx.now).toISOString();
    const undoEntry = {
      schema: 'aipex/journal/1', id: `${undoId}-1`, change: undoId, at, layer: 'user', key: 'state.*',
      from: null, to: { files }, actor: actorOf(ctx), why, via: 'undo',
      approvedBy: g.approvedBy, raisesSpend: false, raisesPermissiveness: false, expiresAt: null, revertOf: id,
    };
    writeGuarded(userPath(ctx.env, 'journal'), `${JSON.stringify(undoEntry)}\n`, [uDir], { append: true });
  } finally { for (const rel of releases.reverse()) { try { rel(); } catch { /* a failed release must not hide the real error */ } } }
  return out(ctx, { ...data, changed: true, changeId: undoId }, [summary, `${undoId} applied.`]);
}

/** Reset: every known key of one file layer goes back to the layer below. Always asks for a human yes (even a saving). `policy.pause` is only `pause`/`resume`'s. */
function resetCmd(ctx, rest) {
  if (rest.length) throw new Fail('USAGE');
  if (ctx.o.allState) return resetAllState(ctx);
  const layer = fileLayer(ctx);
  const re = ctx.o.keys ? globRe(ctx.o.keys) : null;
  const edits = [...fileLeaves(readFiles(ctx, layer)).keys()].filter((k) => k !== 'policy.pause' && specFor(k) && (!re || re.test(k))).map((key) => ({ key, to: undefined }));
  ctx.forceYes = true;
  return writeLayer(ctx, { layer, edits, op: ['reset', layer, ctx.o.keys || '*', edits.map((e) => e.key)], why: ctx.o.why || 'reset' });
}

const PRESET_TOP = ['schema', 'version', 'name', 'extends', 'policy', 'limits', 'agentistics', 'cortex', 'reports', 'hints', 'value'];
const MAX_PRESET = 64 * 1024;

/** A preset text -> `{ edits, errors }`: only known keys the layer may hold, no secret anywhere, no null, no command, no `pause`. */
function checkPreset(raw, layer, name) {
  const bad = (id, key) => ({ edits: [], errors: [errorOf(id, key)] });
  if (SECRET.test(raw)) return bad('SECRET_IN_CONFIG', name);
  let j;
  try { j = JSON.parse(raw); } catch { return bad('IMPORT_BAD', name); }
  if (hasSecret(j)) return bad('SECRET_IN_CONFIG', name); // the decoded object: values and key names, past any \uXXXX escape
  if (!isObj(j) || j.schema !== 'aipex/preset/1' || j.version !== 1 || Object.keys(j).some((k) => !PRESET_TOP.includes(k))) return bad('IMPORT_BAD', name);
  if ((j.name !== undefined && !NAME.test(j.name)) || (j.extends !== undefined && !PROFILES.includes(j.extends))) return bad('IMPORT_BAD', name);
  const edits = []; const errors = [];
  for (const sec of PRESET_TOP.slice(4)) {
    if (j[sec] === undefined) continue;
    if (!isObj(j[sec])) return bad('IMPORT_BAD', name);
    for (const [key, to] of flat(j[sec], sec, new Map())) {
      let spec = null;
      try { refuseKey(key); spec = specFor(key); } catch { /* reported below */ }
      if (!spec || to === null || key.includes('*')) errors.push(errorOf('IMPORT_KEY', key));
      else if (!spec.layers.includes(layer)) errors.push(errorOf('LAYER_NOT_ALLOWED', key));
      else edits.push({ key, to });
    }
  }
  return { edits, errors };
}
const checkCode = (errors) => (errors.some((e) => e.id === 'LAYER_NOT_ALLOWED') ? 7 : 3);

function readPreset(file) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(file)) throw new Fail('IMPORT_BAD', file);
  const p = path.resolve(file);
  let fd;
  try {
    if (fs.realpathSync(p) !== p) throw new Error('link'); // a link in the file or in any parent folder
    fd = fs.openSync(p, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > MAX_PRESET) throw new Error('shape');
    const buf = Buffer.alloc(MAX_PRESET + 1);
    const n = fs.readSync(fd, buf, 0, buf.length, 0); // same descriptor: what was checked is what is read
    if (n > MAX_PRESET) throw new Error('size');
    return buf.toString('utf8', 0, n);
  } catch { throw new Fail('IMPORT_BAD', file); } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ } }
}

function importCmd(ctx, [file, ...extra]) {
  if (!file || extra.length) throw new Fail('USAGE');
  const layer = ctx.o.layer || 'workspace';
  if (!['user', 'workspace'].includes(layer)) throw new Fail('LAYER_NOT_ALLOWED', layer);
  const { edits, errors } = checkPreset(readPreset(file), layer, file);
  if (errors.length) return out(ctx, null, errors.map((e) => `${e.id}: ${e[`message_${ctx.lang}`]}`), checkCode(errors), null, errors);
  if (!edits.length) throw new Fail('IMPORT_BAD', file);
  ctx.forceYes = true;
  ctx.actor = { kind: 'import', label: 'cli' };
  return writeLayer(ctx, { layer, edits, op: ['import', layer, sha(JSON.stringify(edits))], why: ctx.o.why || `import ${path.basename(file)}`, via: 'import' });
}

function validateCmd(ctx, rest) {
  if (rest.length) throw new Fail('USAGE');
  const errors = []; const warnings = [];
  if (ctx.o.file) {
    const r = checkPreset(readPreset(ctx.o.file), ctx.o.layer || 'workspace', ctx.o.file);
    errors.push(...r.errors);
  } else {
    const r = loadEffectiveConfig({ workspace: ctx.workspace, env: ctx.env, now: ctx.now });
    errors.push(...r.errors);
    warnings.push(...r.warnings.map((w) => ({ ...w, message: messages(w.id, w.key)[`message_${ctx.lang}`] })));
    for (const [layer, names] of [['user', ['policy', 'config', 'accounts', 'catalog']], ...(ctx.workspace ? [['workspace', ['policy', 'config']]] : [])]) {
      if (ctx.o.layer && ctx.o.layer !== layer) continue;
      for (const n of names) {
        const raw = readText(layer === 'workspace' ? wsPath(ctx.workspace, n) : userPath(ctx.env, n));
        if (raw === null) continue;
        let j = null; try { j = JSON.parse(raw); } catch { /* the loader reported it */ }
        if (SECRET.test(raw) || hasSecret(j)) errors.push(errorOf('SECRET_IN_CONFIG', `${layer}/${n}.json`));
        if (j && j.version !== undefined && j.version !== 1) errors.push(errorOf('SCHEMA_NEWER', `${layer}/${n}.json`));
      }
    }
  }
  ctx.warnings.push(...warnings);
  return out(ctx, { valid: !errors.length }, errors.length ? errors.map((e) => `${e.id}: ${e[`message_${ctx.lang}`] || e.message_en}`) : [L(ctx.lang, 'Valid.', 'Válido.', 'Válido.')], errors.length ? 3 : 0, null, errors);
}

/** Every schema is at version 1 and there is no step to run yet: this reports each file and refuses a newer one (012 §7.3). A step table goes here when a schema moves to 2. */
function migrateCmd(ctx, rest) {
  if (rest.length) throw new Fail('USAGE');
  const files = []; const errors = [];
  for (const [layer, names] of [['user', ['policy', 'config', 'accounts', 'catalog']], ...(ctx.workspace ? [['workspace', ['policy', 'config']]] : [])]) {
    for (const n of names) {
      const raw = readText(layer === 'workspace' ? wsPath(ctx.workspace, n) : userPath(ctx.env, n));
      if (raw === null) continue;
      let v = null; try { v = JSON.parse(raw).version; } catch { /* unreadable: validate says so */ }
      const status = v === 1 ? 'current' : v === undefined ? 'unversioned' : Number.isInteger(v) && v < 1 ? 'old' : 'newer'; // a hand-written file without a version is read as version 1
      if (status === 'newer' || status === 'old') errors.push(errorOf(status === 'newer' ? 'SCHEMA_NEWER' : 'SCHEMA_OLD', `${layer}/${n}.json`));
      files.push({ layer, file: `${n}.json`, version: v, status });
    }
  }
  return out(ctx, { files, changed: false }, errors.length ? errors.map((e) => `${e.id}: ${e[`message_${ctx.lang}`]}`) : [L(ctx.lang, 'Nothing to migrate.', 'Nada a migrar.', 'Nada que migrar.')], errors.length ? 3 : 0, null, errors);
}

// ---- entry

const VALUE = ['keys', 'file', 'layer', 'why', 'expires', 'until', 'since', 'key', 'out', 'preset-name', 'extends', 'kinds', 'workspace', 'lang', 'via'];
const FLAG = ['json', 'dry-run', 'yes', 'quiet', 'no-color', 'source', 'all-state'];
const camel = (s) => s.replace(/-(\w)/g, (_, c) => c.toUpperCase());

function parse(argv) {
  const o = {}; const args = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const name = a.startsWith('--') ? a.slice(2) : null;
    if (name === null) args.push(a);
    else if (FLAG.includes(name)) o[camel(name)] = true; // --yes is accepted and never stands for a human (§4.3)
    else if (VALUE.includes(name) && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) o[camel(name)] = argv[++i];
    else return { o: { json: argv.includes('--json') }, args, bad: true };
  }
  const bad = (o.lang && !isLang(o.lang)) || (o.layer && !LAYERS.includes(o.layer)) || (o.via && !['cli', 'skill'].includes(o.via));
  return { o, args, bad };
}

/** `argv` starts at the command: `config set ...`, `explain ...`, `history`, `undo`, `profile ...`, `export`, `overrides ...`. */
export function cli(argv, { log = console.log, err = console.error, env = process.env, input, terminal } = {}) {
  const [head, ...tail] = argv;
  const { o, args, bad } = parse(tail);
  const sub = head === 'config' ? args.shift() : null;
  const ctx = newCtx(o, { log, err, env, input, terminal });
  ctx.command = head === 'config' ? `config ${sub}` : ['profile', 'overrides'].includes(head) ? `${head} ${args[0] || ''}`.trim() : head;
  const run = { config: { set: setCmd, get: getCmd, unset: unsetCmd, validate: validateCmd, migrate: migrateCmd }[sub], reset: resetCmd, import: importCmd, validate: validateCmd, explain: explainCmd, history: historyCmd, undo: undoCmd, profile: profileCmd, export: exportCmd, overrides: overridesCmd }[head];
  try {
    if (bad || !run) throw new Fail('USAGE');
    if (hasSecret(o.why)) throw new Fail('SECRET_IN_CONFIG', 'why'); // every command, before anything is written
    return run(ctx, args);
  } catch (e0) {
    const e = e0 instanceof SchemaNewerError ? new Fail('SCHEMA_NEWER', e0.file) : e0; // 044 R2: a state file of a newer AIPEx, refused with the same text and exit as a newer config
    if (!(e instanceof Fail)) throw e;
    const error = errorOf(e.id, e.key, e.extra);
    if (o.json) out(ctx, null, [], 0, null, [error]); else err(`${error.id}: ${error[`message_${ctx.lang}`]}`);
    return M[e.id][0];
  }
}
