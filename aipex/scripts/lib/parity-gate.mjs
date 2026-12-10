// Spec 022 §3.5 / 046: the release refuses a native capability that no recorded proof backs on the CLI version observed.
// Pure: it reads the adapter table and the parity block, never a CLI, a clock or the network. Names no absolute path.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pick, LANGS } from './common-i18n.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const FIXTURES = path.join(ROOT, 'tests', 'fixtures', 'harness');
export const loadParity = (root = ROOT) => JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'data', 'harness-verification.json'), 'utf8')).parity;

const MSG = {
  NO_PROOF: ['{harness}: native capability "{capability}" is declared supported but the proof "{field}" is missing or not native; record a probe on the CLI version seen, or turn the flag off.', '{harness}: a capacidade nativa "{capability}" está declarada como suportada, mas a prova "{field}" falta ou não é nativa; grave uma sonda na versão vista do CLI, ou desligue a flag.', '{harness}: la capacidad nativa "{capability}" está declarada como soportada, pero la prueba "{field}" falta o no es nativa; registra una sonda en la versión vista del CLI, o apaga la flag.'],
  NO_FIRE: ['{harness}: native capability "{capability}" is declared supported but no real fired-hook record "{field}" (evidence live) exists.', '{harness}: a capacidade nativa "{capability}" está declarada como suportada, mas não há registro de hook disparado de verdade "{field}" (evidência live).', '{harness}: la capacidad nativa "{capability}" está declarada como soportada, pero no hay registro de un hook disparado de verdad "{field}" (evidencia live).'],
  STALE: ['{harness}: the proof "{field}" for "{capability}" was recorded on CLI {recorded}, not on the version observed ({seen}); probe again.', '{harness}: a prova "{field}" de "{capability}" foi gravada no CLI {recorded}, não na versão observada ({seen}); sonde de novo.', '{harness}: la prueba "{field}" de "{capability}" se registró en el CLI {recorded}, no en la versión observada ({seen}); sondea de nuevo.'],
  NO_FIXTURE: ['{harness}: the proof "{field}" for "{capability}" names a fixture that is missing or empty.', '{harness}: a prova "{field}" de "{capability}" cita uma fixture que falta ou está vazia.', '{harness}: la prueba "{field}" de "{capability}" cita un fixture que falta o está vacío.'],
  BAD_FIXTURE: ['{harness}: the proof "{field}" for "{capability}" names a fixture that is outside this harness\'s fixtures folder or is not valid JSON.', '{harness}: a prova "{field}" de "{capability}" cita uma fixture fora da pasta de fixtures deste harness ou com JSON inválido.', '{harness}: la prueba "{field}" de "{capability}" cita un fixture fuera de la carpeta de fixtures de este harness o con JSON inválido.'],
  NO_VERSION: ['{harness}: the proof "{field}" for "{capability}" has no recorded CLI version (in the harness row or in the proof).', '{harness}: a prova "{field}" de "{capability}" não tem versão do CLI gravada (na linha do harness ou na prova).', '{harness}: la prueba "{field}" de "{capability}" no tiene versión del CLI registrada (en la fila del harness o en la prueba).'],
  BAD_ENTRY: ['{harness}: native capability "{capability}" is not a record with a "proof"; fix the adapter entry or remove it.', '{harness}: a capacidade nativa "{capability}" não é um registro com "proof"; corrija a entrada do adaptador ou remova-a.', '{harness}: la capacidad nativa "{capability}" no es un registro con "proof"; corrige la entrada del adaptador o elimínala.'],
};
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');
export const issueText = (i, lang = 'en') => fill(pick(MSG[i.code], LANGS.includes(lang) ? lang : 'en'), i);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isVersion = (v) => typeof v === 'string' && v.trim() !== '';

/** `null` when the fixture is a sound proof file of harness `h`, else the issue code. */
function fixtureProblem(fixtures, h, rel) {
  if (typeof rel !== 'string' || !rel) return 'NO_FIXTURE';
  const parts = rel.split(/[\\/]/);
  if (path.isAbsolute(rel) || parts.includes('..') || parts[0] !== h) return 'BAD_FIXTURE';
  let text;
  try {
    const real = fs.realpathSync(path.join(fixtures, rel)); // a link out of the folder is outside it too
    if (!real.startsWith(fs.realpathSync(path.join(fixtures, h)) + path.sep)) return 'BAD_FIXTURE';
    text = fs.readFileSync(real, 'utf8');
  } catch { return 'NO_FIXTURE'; }
  if (!text.trim()) return 'NO_FIXTURE';
  if (rel.endsWith('.json')) { try { JSON.parse(text); } catch { return 'BAD_FIXTURE'; } }
  return null;
}

/** Spec 022 §3.5: the harness whose native support is the baseline, not a parity claim. */
const BASELINE = 'claude';

/**
 * Problems of the declared native capabilities: `[{ code, harness, capability, field, ... }]`, `[]` when every one is proven.
 * Every adapter but the baseline is checked, with or without a parity row. A capability is declared by a `preToolHook` /
 * `sessionStart` flag that is anything but the boolean `false`, or by a native entry of the adapter or of `parity.adapters`
 * (the adapter table drops an unproven entry, so the declaration in the data is what still names it).
 * "The version observed" is the version recorded in the harness row: no CLI is run here.
 */
export function capabilityIssues(adapters, parity, { fixtures = FIXTURES } = {}) {
  const out = [];
  for (const [h, a] of Object.entries(adapters)) {
    if (h === BASELINE) continue;
    const row = parity?.harnesses?.[h] || {}; const f = row.fields || {};
    const check = (capability, field, live) => {
      const c = f[field];
      const bad = (code, extra) => out.push({ code, harness: h, capability, field, ...extra });
      if (!isObj(c) || c.status !== 'native' || (live && c.evidence !== 'live')) return bad(live ? 'NO_FIRE' : 'NO_PROOF');
      if (!isVersion(row.cliVersion) || !isVersion(c.cliVersion)) bad('NO_VERSION');
      else if (c.cliVersion !== row.cliVersion) bad('STALE', { recorded: c.cliVersion, seen: row.cliVersion });
      const fx = fixtureProblem(fixtures, h, c.fixture);
      if (fx) bad(fx);
    };
    const need = (capability, fields, fire) => {
      for (const field of fields) check(capability, field, false);
      if (fire) check(capability, fire, true);
    };
    if (a.preToolHook !== false) need('preToolHook', ['hooks.deny', 'hooks.trust'], 'hooks.fire.preTool');
    if (a.sessionStart !== false) need('sessionStart', ['hooks.sessionContext'], 'hooks.fire.sessionStart');
    if (!isObj(a.native)) { out.push({ code: 'BAD_ENTRY', harness: h, capability: 'native', field: '' }); continue; }
    for (const [name, item] of Object.entries({ ...parity?.adapters?.[h]?.native, ...a.native })) {
      if (!isObj(item)) out.push({ code: 'BAD_ENTRY', harness: h, capability: `native.${name}`, field: '' });
      else need(`native.${name}`, [item.proof], null);
    }
  }
  return out;
}
