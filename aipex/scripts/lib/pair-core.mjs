// Pair guard: a commit may not stage only part of a declared group of files.
import fs from 'node:fs';
import path from 'node:path';
import { pickLang } from './pair-i18n.mjs';
import { wsPath } from './paths.mjs';

export const DEFAULT_PAIRS = [['CLAUDE.md', 'AGENTS.md']];
export const ESCAPE = 'AIPEX_PAIR_ANY';

/** Reads `pairs` from <root>/.aipex/config.json; falls back to the default. */
export function loadPairs(root, warn = () => {}) {
  const file = wsPath(root, 'config');
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return DEFAULT_PAIRS;
  }
  try {
    const cfg = JSON.parse(raw);
    if (cfg.pairs === undefined) return DEFAULT_PAIRS;
    const ok =
      Array.isArray(cfg.pairs) &&
      cfg.pairs.every((p) => Array.isArray(p) && p.length >= 2 && p.every((f) => typeof f === 'string' && f));
    if (ok) return cfg.pairs;
    warn(`invalid "pairs" in ${file}; using the default`);
  } catch {
    warn(`unreadable ${file}; using the default`);
  }
  return DEFAULT_PAIRS;
}

/**
 * Returns the first group that is only partly staged, or null. Comparison is literal and whole-path.
 * `existing` (optional Set of paths in HEAD, the index or staged) limits each group to files that
 * exist: a group with fewer than two existing members does not apply.
 */
export function findViolation(staged, pairs, existing = null) {
  const set = new Set(staged.map((f) => f.replace(/\\/g, '/')));
  for (const g of pairs) {
    const group = existing ? g.filter((f) => existing.has(f) || set.has(f)) : g;
    if (group.length < 2) continue;
    const present = group.filter((f) => set.has(f));
    if (present.length > 0 && present.length < group.length) {
      return { present, missing: group.filter((f) => !set.has(f)), group };
    }
  }
  return null;
}

const T = {
  en: (v, escape) =>
    [
      '',
      '  COMMIT BLOCKED: files that must change together are only half staged.',
      '',
      `  Staged:      ${v.present.join(', ')}`,
      `  Left out:    ${v.missing.join(', ')}`,
      '',
      '  These files are kept in step on purpose. If only one changes, the',
      '  tool that reads the other keeps working from stale instructions,',
      '  and nothing breaks loudly enough to notice.',
      '',
      '  What to do:',
      `    1. Bring the same change to: ${v.missing.join(', ')}`,
      `    2. Stage it:  git add ${v.missing.join(' ')}`,
      '    3. Commit again.',
      '',
      '  If only one file really needs to change (a typo, a section that exists',
      '  in just one of them), repeat the commit with:',
      `    ${escape}=1 git commit ...`,
      '  Prefer this over --no-verify, which turns off every hook.',
      '',
    ].join('\n'),
  pt: (v, escape) =>
    [
      '',
      '  COMMIT BLOQUEADO: arquivos que devem mudar juntos estão só pela metade no stage.',
      '',
      `  No stage:    ${v.present.join(', ')}`,
      `  Ficou fora:  ${v.missing.join(', ')}`,
      '',
      '  Estes arquivos são mantidos em sincronia de propósito. Se só um muda,',
      '  a ferramenta que lê o outro segue com instruções velhas, e nada',
      '  quebra alto o bastante para alguém perceber.',
      '',
      '  O que fazer:',
      `    1. Leve a mesma mudança para: ${v.missing.join(', ')}`,
      `    2. Coloque no stage:  git add ${v.missing.join(' ')}`,
      '    3. Commite de novo.',
      '',
      '  Se só um arquivo precisa mudar de verdade (erro de digitação, seção que',
      '  existe em um só), repita o commit assim:',
      `    ${escape}=1 git commit ...`,
      '  Prefira isto a --no-verify, que desliga todos os ganchos.',
      '',
    ].join('\n'),
  es: (v, escape) =>
    [
      '',
      '  COMMIT BLOQUEADO: archivos que deben cambiar juntos están solo a medias en el stage.',
      '',
      `  En el stage: ${v.present.join(', ')}`,
      `  Quedó fuera: ${v.missing.join(', ')}`,
      '',
      '  Estos archivos se mantienen sincronizados a propósito. Si solo cambia uno,',
      '  la herramienta que lee el otro sigue con instrucciones viejas, y nada',
      '  se rompe lo bastante fuerte como para que alguien lo note.',
      '',
      '  Qué hacer:',
      `    1. Lleva el mismo cambio a: ${v.missing.join(', ')}`,
      `    2. Ponlo en el stage:  git add ${v.missing.join(' ')}`,
      '    3. Haz commit de nuevo.',
      '',
      '  Si solo un archivo necesita cambiar de verdad (una errata, una sección que',
      '  existe en uno solo), repite el commit así:',
      `    ${escape}=1 git commit ...`,
      '  Prefiere esto a --no-verify, que apaga todos los hooks.',
      '',
    ].join('\n'),
};
const RELEASED = {
  en: `  ${ESCAPE} is set: commit allowed anyway.\n`,
  pt: `  ${ESCAPE} ligado: commit liberado mesmo assim.\n`,
  es: `  ${ESCAPE} activado: commit permitido de todos modos.\n`,
};

/** Pure decision: {code, stderr}. */
export function check(staged, pairs, env = process.env, existing = null) {
  const v = findViolation(staged, pairs, existing);
  if (!v) return { code: 0, stderr: '' };
  const lang = pickLang(env);
  const msg = T[lang](v, ESCAPE) + '\n';
  if (/^(1|true)$/i.test(env[ESCAPE] || '')) return { code: 0, stderr: msg + RELEASED[lang] };
  return { code: 1, stderr: msg };
}
