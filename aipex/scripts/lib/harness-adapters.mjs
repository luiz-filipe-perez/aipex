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
    install: { kind: 'plugin' }, detect: { bin: 'claude', dir: '.claude' }, sessionStart: true, usage: 'none', reader: null,
  },
  codex: {
    launch: {
      command: ['codex', 'exec'], model: ['-m', '{model}'],
      effort: { how: 'arg', arg: ['-c', 'model_reasoning_effort={effort}'], map: { max: 'xhigh' } },
      readOnly: ['-s', 'read-only'],
    },
    preToolHook: false,
    install: { kind: 'markdown', file: 'AGENTS.md' }, detect: { bin: 'codex', dir: '.codex' }, sessionStart: false, usage: 'none', reader: null,
  },
  gemini: {
    launch: { command: ['gemini'], model: ['-m', '{model}'], effort: { how: 'none' } },
    preToolHook: false,
    install: { kind: 'markdown', file: 'GEMINI.md' }, detect: { bin: 'gemini', dir: '.gemini' }, sessionStart: false, usage: 'none', reader: null,
  },
  // Spec 031 state `adapter`: usage none, no reader, no model argument until a live check (020 section 4, 031 section 3.1). Names and
  // instruction files come from the 020 section 3.1 table; the owner confirms them on a real install (P1). `launch.model: []` = none verified.
  cursor: {
    launch: { command: ['cursor-agent'], model: [], effort: { how: 'none' } },
    preToolHook: false,
    install: { kind: 'markdown', file: 'AGENTS.md' }, detect: { bin: 'cursor-agent', dir: '.cursor' }, sessionStart: false, usage: 'none', reader: null,
  },
  copilot: {
    launch: { command: ['copilot'], model: [], effort: { how: 'none' } },
    preToolHook: false,
    install: { kind: 'markdown', file: 'AGENTS.md' }, detect: { bin: 'copilot', dir: '.copilot' }, sessionStart: false, usage: 'none', reader: null,
  },
  kimi: {
    launch: { command: ['kimi'], model: [], effort: { how: 'none' } },
    preToolHook: false,
    install: { kind: 'markdown', file: 'AGENTS.md' }, detect: { bin: 'kimi', dir: '.kimi' }, sessionStart: false, usage: 'none', reader: null,
  },
});

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CREDENTIAL_RE = /(auth|token|credential|secret|cookie|keychain|password)/i;

export const USAGE_VALUES = Object.freeze(['reported', 'counted', 'none']);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const strings = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x.length > 0);
const nonEmptyStr = (v) => typeof v === 'string' && v.trim().length > 0;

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
  if (typeof a.sessionStart !== 'boolean') e('sessionStart must be a boolean');
  return bad;
}
