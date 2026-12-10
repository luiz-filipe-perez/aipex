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
};
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');
export const issueText = (i, lang = 'en') => fill(pick(MSG[i.code], LANGS.includes(lang) ? lang : 'en'), i);

/**
 * Problems of the declared native capabilities: `[{ code, harness, capability, field, ... }]`, `[]` when every one is proven.
 * A capability is declared by a true `preToolHook` / `sessionStart` flag, or by an entry of `adapter.native`.
 */
export function capabilityIssues(adapters, parity, { fixtures = FIXTURES } = {}) {
  const out = [];
  for (const h of Object.keys(parity?.harnesses || {})) {
    const a = adapters[h]; const row = parity.harnesses[h]; const f = row.fields || {};
    if (!a) continue;
    const need = (capability, fields, fire) => {
      for (const field of fields) {
        const c = f[field];
        if (!c || c === 'unknown' || c.status !== 'native') { out.push({ code: 'NO_PROOF', harness: h, capability, field }); continue; }
        if (c.cliVersion !== row.cliVersion) out.push({ code: 'STALE', harness: h, capability, field, recorded: c.cliVersion, seen: row.cliVersion });
        const fx = c.fixture && path.join(fixtures, c.fixture);
        if (!fx || !fs.existsSync(fx) || !fs.statSync(fx).isFile() || fs.statSync(fx).size === 0) out.push({ code: 'NO_FIXTURE', harness: h, capability, field });
      }
      if (fire) {
        const c = f[fire];
        if (!c || c === 'unknown' || c.status !== 'native' || c.evidence !== 'live') out.push({ code: 'NO_FIRE', harness: h, capability, field: fire });
        else if (c.cliVersion !== row.cliVersion) out.push({ code: 'STALE', harness: h, capability, field: fire, recorded: c.cliVersion, seen: row.cliVersion });
      }
    };
    if (a.preToolHook === true) need('preToolHook', ['hooks.deny', 'hooks.trust'], 'hooks.fire.preTool');
    if (a.sessionStart === true) need('sessionStart', ['hooks.sessionContext'], 'hooks.fire.sessionStart');
    for (const [name, item] of Object.entries(a.native || {})) need(`native.${name}`, [item.proof], null);
  }
  return out;
}
