// Language selection shared by the resolve-* and pair-* helpers (self-contained).
export function pickLang(env = process.env) {
  const raw = String(env.AIPEX_LANG || env.LANG || '').toLowerCase();
  return raw.startsWith('pt') ? 'pt' : 'en';
}
