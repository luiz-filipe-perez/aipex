// Language selection shared by the resolve-* and pair-* helpers (self-contained).
import { lang } from './common-i18n.mjs';
export const pickLang = (env = process.env) => lang(env);
