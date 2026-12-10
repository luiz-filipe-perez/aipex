import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PARITY = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data', 'harness-verification.json'), 'utf8')).parity;
const nativeFromProofs = (h) => Object.fromEntries(Object.entries(PARITY.adapters?.[h]?.native || {})
  .filter(([, item]) => PARITY.harnesses?.[h]?.fields?.[item.proof]?.status === 'native'));
// F4: a SessionStart/PreToolUse flag is true only with a REAL fired-hook record (`hooks.fire.<event>`, evidence live) on top of the native schema proof.
export const firedLive = (h, ev) => PARITY.harnesses?.[h]?.fields?.[`hooks.fire.${ev}`]?.evidence === 'live' && PARITY.harnesses[h].fields[`hooks.fire.${ev}`].status === 'native';
const fallbackFromProofs = (h, file) => PARITY.adapters?.[h]?.fallback || { kind: 'markdown', file };

// Spec 020 §3.2.2: what each installed harness declares for the Spec 010 router and guard. The shipped catalog
// (`scripts/data/catalog.json`) copies `launch` and `preToolHook`; `tests/catalog.test.mjs` keeps them equal.
// `launch.command` starts a non-interactive run, `launch.model` passes the model, `effort.how` is `arg`, `suffix`,
// `frontmatter` (the role file carries it) or `none`; `readOnly`, when present, is the harness's read-only mode
// (Spec 023 §3.10). `preToolHook` says whether AIPEx installs the explicit-model guard as a pre-tool hook there;
// without it the managed instruction block carries the one-line fallback (020 §3.2). No model names here.
// Also here, and not in the catalog: `install` (what `install.mjs` does for the harness: `plugin`, or `markdown` with the
// instruction `file`), `sessionStart` (a SessionStart hook ships; otherwise the managed block carries the pointers, 020 §3.2)
// `detect` (Spec 008 §2, `--harness auto`: CLI name on PATH, folder in home or workspace) and `usage` (020 §3.2.1: `reported` | `counted` | `none`) with its `reader`. Every harness ships `usage: none` and
// `reader: null` until verified live (compat row 9); `validateAdapter` refuses anything else without a dated reader.
export const ADAPTERS = Object.freeze({
  claude: {
    launch: { command: ['claude', '-p'], model: ['--model', '{model}'], effort: { how: 'frontmatter' } },
    preToolHook: true,
    install: { kind: 'plugin' }, fallback: { kind: 'markdown', file: 'AGENTS.md' }, native: {}, detect: { bin: 'claude', dir: '.claude' }, sessionStart: true, usage: 'none', reader: null,
  },
  codex: {
    launch: {
      command: ['codex', 'exec'], model: ['-m', '{model}'],
      effort: { how: 'arg', arg: ['-c', 'model_reasoning_effort={effort}'], map: { max: 'xhigh' } },
      readOnly: ['-s', 'read-only'],
    },
    preToolHook: false,
    install: { kind: 'markdown', file: 'AGENTS.md' }, fallback: fallbackFromProofs('codex', 'AGENTS.md'), native: nativeFromProofs('codex'), detect: { bin: 'codex', dir: '.codex' }, sessionStart: firedLive('codex', 'sessionStart'), usage: 'none', reader: null,
  },
  gemini: {
    launch: { command: ['gemini'], model: ['-m', '{model}'], effort: { how: 'none' } },
    preToolHook: false,
    install: { kind: 'markdown', file: 'GEMINI.md' }, fallback: fallbackFromProofs('gemini', 'GEMINI.md'), native: nativeFromProofs('gemini'), detect: { bin: 'gemini', dir: '.gemini' }, sessionStart: firedLive('gemini', 'sessionStart'), usage: 'none', reader: null,
  },
  // Spec 031 state `adapter`: usage none, no reader, no model argument until a live check (020 section 4, 031 section 3.1). Names and
  // instruction files come from the 020 section 3.1 table; the owner confirms them on a real install (P1). `launch.model: []` = none verified.
  cursor: {
    launch: { command: ['cursor-agent'], model: [], effort: { how: 'none' } },
    preToolHook: false,
    install: { kind: 'markdown', file: 'AGENTS.md' }, fallback: { kind: 'markdown', file: 'AGENTS.md' }, native: {}, detect: { bin: 'cursor-agent', dir: '.cursor' }, sessionStart: false, usage: 'none', reader: null,
  },
  copilot: {
    launch: { command: ['copilot'], model: [], effort: { how: 'none' } },
    preToolHook: false,
    install: { kind: 'markdown', file: 'AGENTS.md' }, fallback: { kind: 'markdown', file: 'AGENTS.md' }, native: {}, detect: { bin: 'copilot', dir: '.copilot' }, sessionStart: false, usage: 'none', reader: null,
  },
  kimi: {
    launch: { command: ['kimi'], model: [], effort: { how: 'none' } },
    preToolHook: false,
    install: { kind: 'markdown', file: 'AGENTS.md' }, fallback: { kind: 'markdown', file: 'AGENTS.md' }, native: {}, detect: { bin: 'kimi', dir: '.kimi' }, sessionStart: false, usage: 'none', reader: null,
  },
});

const CREDENTIAL_RE = /(auth|token|credential|secret|cookie|keychain|password)/i;

export const USAGE_VALUES = Object.freeze(['reported', 'counted', 'none']);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const strings = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x.length > 0);
const nonEmptyStr = (v) => typeof v === 'string' && v.trim().length > 0;

/** F2: descriptive native entries require a matching native proof and never replace fallback. */
export function nativeAdapterProblems(adapters, parity = PARITY) {
  const bad = [];
  for (const [h, adapter] of Object.entries(adapters)) {
    if (!isObj(adapter.fallback) || adapter.fallback.kind !== 'markdown' || !nonEmptyStr(adapter.fallback.file)) bad.push(`${h}: fallback must be a Markdown file`);
    if (!isObj(adapter.native)) { bad.push(`${h}: native must be a record`); continue; }
    for (const [name, item] of Object.entries(adapter.native)) {
      const at = `${h}.${name}`;
      if (!isObj(item)) { bad.push(`${at}: native entry must be a record`); continue; }
      if (!nonEmptyStr(item.proof) || parity?.harnesses?.[h]?.fields?.[item.proof]?.status !== 'native') bad.push(`${at}: proof ${item.proof || 'missing'} is not native`);
      if (!nonEmptyStr(item.path) || !item.path.startsWith('.') || path.isAbsolute(item.path) || item.path.includes('..')) bad.push(`${at}: path must stay project-relative`);
      if (!['json', 'toml', 'markdown'].includes(item.format)) bad.push(`${at}: format must be json, toml or markdown`);
      const own = item.ownership;
      const okFile = isObj(own) && own.mode === 'file' && own.prefix === 'aipex-' && item.path.split('/').slice(-2).some((x) => x.startsWith('aipex-'));
      const okItem = isObj(own) && own.mode === 'item' && own.marker === 'aipex' && Array.isArray(own.at) && own.at.length > 0 && own.at.every(nonEmptyStr) && item.format === 'json';
      if (!okFile && !okItem) bad.push(`${at}: ownership must be a whole aipex-* file or one marked item of a JSON array`);
      for (const lang of ['en', 'pt', 'es']) if (!nonEmptyStr(item.manualTrust?.[lang])) bad.push(`${at}: manualTrust.${lang} missing`);
    }
  }
  return bad;
}

/** Problems of one adapter record (`[]` when sound). Checks Spec 027 §3.1 fields, X7 and X15. */
export function validateAdapter(name, a, { rootDir = ROOT } = {}) {
  const bad = [];
  const e = (msg) => bad.push(`${name}: ${msg}`);
  if (!isObj(a)) return [`${name}: not a record`];
  if (!USAGE_VALUES.includes(a.usage)) e('usage must be reported, counted or none');
  else if (a.usage === 'none') { if (a.reader !== null) e('usage none carries no reader'); }
  else if (!isObj(a.reader) || typeof a.reader.verifiedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(a.reader.verifiedAt) || Number.isNaN(Date.parse(a.reader.verifiedAt))) {
    e('a usage reader needs verifiedAt (live verification date)');
  } else {
    if (!nonEmptyStr(a.reader.parse)) e('usage reader needs reader.parse');
    if (!nonEmptyStr(a.reader.cliVersionSeen)) e('usage reader needs reader.cliVersionSeen');
    if (!nonEmptyStr(a.reader.fixtures)) e('usage reader needs reader.fixtures');
    else {
      const fixDir = path.resolve(rootDir, a.reader.fixtures);
      if (!fs.existsSync(fixDir) || !fs.statSync(fixDir).isDirectory()) e('reader.fixtures folder does not exist');
    }
    if (a.usage === 'reported') {
      if (!strings(a.reader.command)) e('reported needs reader.command');
      else if (a.reader.command.some((s) => CREDENTIAL_RE.test(s))) e('reader.command must not reference credentials');
      if (typeof a.reader.networkByCli !== 'boolean') e('reported needs reader.networkByCli boolean');
    } else if (a.usage === 'counted') {
      if (!strings(a.reader.files)) e('counted needs reader.files');
      else {
        const homeDir = a.detect && a.detect.dir ? a.detect.dir : null;
        if (!homeDir) e('counted needs detect.dir so reader.files can be confined');
        for (const f of a.reader.files) {
          if (CREDENTIAL_RE.test(f)) e('reader.files must not reference credentials');
          if (/(^|[\\/])\.\.([\\/]|$)/.test(f)) e('reader.files must not contain ..');
          if (homeDir && !f.startsWith(`~/${homeDir}/`) && f !== `~/${homeDir}`) e(`reader.files must stay under ~/${homeDir}/`);
        }
      }
    }
  }
  if (!isObj(a.install) || !['plugin', 'markdown'].includes(a.install.kind)) e('install.kind must be plugin or markdown');
  else if (a.install.kind === 'markdown' && typeof a.install.file !== 'string') e('install.file missing');
  if (!isObj(a.fallback) || a.fallback.kind !== 'markdown' || !nonEmptyStr(a.fallback.file)) e('fallback must be a Markdown file');
  if (!isObj(a.native)) e('native must be a record');
  if (typeof a.sessionStart !== 'boolean') e('sessionStart must be a boolean');
  return bad;
}
