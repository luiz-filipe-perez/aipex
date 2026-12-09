// Shared i18n helper: message tables keyed by language, en is the base.
// 043: en (base), es, pt (pt-BR). A tuple is [en, pt, es]; a missing text falls back to English, never to a key or to another language.
export const LANGS = ['en', 'pt', 'es'];
const COL = { en: 0, pt: 1, es: 2 };
/** True for a language code AIPEx speaks (the values `--lang` accepts). */
export const isLang = (x) => LANGS.includes(x);
/** The language a locale string asks for: `es...` Spanish, `pt...` Portuguese, anything else English. */
export function langOf(v) {
  const s = String(v || '');
  return /^es/i.test(s) ? 'es' : /^pt/i.test(s) ? 'pt' : 'en';
}
export function lang(env = process.env) {
  return langOf(env.AIPEX_LANG || env.LANG || env.LC_ALL || '');
}
/** `[en, pt, es]` -> the text of `l`, English when that column is empty. */
export const pick = (tuple, l) => tuple[COL[l] ?? 0] || tuple[0];
/** Inline three-way text: `L(lang, 'English', 'Português', 'Español')`; Spanish falls back to English. */
export const L = (l, en, pt, es) => (l === 'pt' ? pt : l === 'es' ? (es ?? en) : en);
/** Adds the Spanish column to a `{ ID: [en, pt] }` table from `{ ID: es }`. */
export function withEs(table, es) {
  const out = {};
  for (const [k, v] of Object.entries(table)) out[k] = typeof v === 'string' ? v : [v[0], v[1], es[k] ?? v[2] ?? v[0]];
  return out;
}
/** `{ message_en, message_pt, message_es }` from a tuple, each filled by `fill`. */
export const msgObj = (tuple, fill = (s) => s) => ({ message_en: fill(pick(tuple, 'en')), message_pt: fill(pick(tuple, 'pt')), message_es: fill(pick(tuple, 'es')) });

// 039 R3 and 040 R3: one text, used by every command that says it.
export const LAYOUT_OLD_EN = 'The state layout is old. Run `aipex migrate --workspace <dir>` first (add --dry-run to preview).';
export const LAYOUT_OLD_PT = 'O layout do estado está antigo. Rode `aipex migrate --workspace <dir>` antes (com --dry-run para ver antes).';
export const LAYOUT_NEWER_EN = 'The state layout was written by a newer AIPEx. Update AIPEx; do not run `aipex migrate`.';
export const LAYOUT_NEWER_PT = 'O layout do estado foi escrito por um AIPEx mais novo. Atualize o AIPEx; não rode `aipex migrate`.';
export const NO_TERMINAL_EN = 'Approval needs a terminal: this needs your yes, and no terminal is attached, so no token was issued. Run it in a terminal of your own.';
export const NO_TERMINAL_PT = 'A aprovação precisa de um terminal: isto precisa do seu sim e não há terminal, então nenhum token foi emitido. Rode num terminal seu.';
export const APPROVAL_STORE_EN = 'The approval token could not be saved (the AIPEX user folder is not writable), so no token was issued and nothing was written.';
export const LAYOUT_OLD_ES = 'La estructura del estado es antigua. Ejecuta `aipex migrate --workspace <dir>` primero (con --dry-run para verlo antes).';
export const LAYOUT_NEWER_ES = 'La estructura del estado la escribió un AIPEx más nuevo. Actualiza AIPEx; no ejecutes `aipex migrate`.';
export const NO_TERMINAL_ES = 'La aprobación necesita una terminal: esto necesita tu sí y no hay ninguna terminal conectada, así que no se emitió ningún token. Ejecútalo en una terminal tuya.';
export const APPROVAL_STORE_ES = 'No se pudo guardar el token de aprobación (la carpeta de usuario de AIPEX no admite escritura), así que no se emitió ningún token y no se escribió nada.';
export const APPROVAL_STORE_PT = 'Não foi possível guardar o token de aprovação (a pasta de usuário do AIPEX não aceita escrita), então nenhum token foi emitido e nada foi gravado.';

export function makeT(tables, env = process.env) {
  const l = lang(env);
  return (key, vars = {}) => {
    const s = (tables[l] && tables[l][key]) || tables.en[key] || key;
    return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
  };
}
