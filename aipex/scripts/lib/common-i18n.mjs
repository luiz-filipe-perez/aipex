// Shared i18n helper: message tables keyed by language, en is the base.
export function lang(env = process.env) {
  const v = env.AIPEX_LANG || env.LANG || '';
  return /^pt/i.test(v) ? 'pt' : 'en';
}

// 039 R3 and 040 R3: one text, used by every command that says it.
export const LAYOUT_OLD_EN = 'The state layout is old. Run `aipex migrate --workspace <dir>` first (add --dry-run to preview).';
export const LAYOUT_OLD_PT = 'O layout do estado está antigo. Rode `aipex migrate --workspace <dir>` antes (com --dry-run para ver antes).';
export const LAYOUT_NEWER_EN = 'The state layout was written by a newer AIPEx. Update AIPEx; do not run `aipex migrate`.';
export const LAYOUT_NEWER_PT = 'O layout do estado foi escrito por um AIPEx mais novo. Atualize o AIPEx; não rode `aipex migrate`.';
export const NO_TERMINAL_EN = 'Approval needs a terminal: this needs your yes, and no terminal is attached, so no token was issued. Run it in a terminal of your own.';
export const NO_TERMINAL_PT = 'A aprovação precisa de um terminal: isto precisa do seu sim e não há terminal, então nenhum token foi emitido. Rode num terminal seu.';
export const APPROVAL_STORE_EN = 'The approval token could not be saved (the AIPEX user folder is not writable), so no token was issued and nothing was written.';
export const APPROVAL_STORE_PT = 'Não foi possível guardar o token de aprovação (a pasta de usuário do AIPEX não aceita escrita), então nenhum token foi emitido e nada foi gravado.';

export function makeT(tables, env = process.env) {
  const l = lang(env);
  return (key, vars = {}) => {
    const s = (tables[l] && tables[l][key]) ?? tables.en[key] ?? key;
    return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
  };
}
