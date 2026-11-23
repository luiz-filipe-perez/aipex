// Shared i18n helper: message tables keyed by language, en is the base.
export function lang(env = process.env) {
  const v = env.AIPE_MOD_LANG || env.LANG || '';
  return /^pt/i.test(v) ? 'pt' : 'en';
}

export function makeT(tables, env = process.env) {
  const l = lang(env);
  return (key, vars = {}) => {
    const s = (tables[l] && tables[l][key]) ?? tables.en[key] ?? key;
    return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
  };
}
