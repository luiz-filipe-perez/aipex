// `aipex hints off`: sets `hints.agentistics` to false in the user config (Spec 019 §3.6, one-line off).
// Keeps every other key. A config that cannot be read is refused and left untouched.
import fs from 'node:fs';
import { userPath, userDir } from './lib/paths.mjs';
import { writeGuarded } from './lib/safe-fs.mjs';
import { acquireConfigLock, CONFIG_BUSY_TEXT } from './lib/config-write.mjs';

const USAGE = 'usage: aipex hints off';

export function cli(argv, { log = console.log, err = console.error, env = process.env } = {}) {
  if (argv.length !== 1 || argv[0] !== 'off') { err(USAGE); return 2; }
  const file = userPath(env, 'config');
  const release = acquireConfigLock(env); // read, change and write under the common lock (R2-N5)
  if (!release) { err(`CONFIG_BUSY: ${CONFIG_BUSY_TEXT[0]}`); return 9; }
  try { return hintsOff(file, env, log, err); } finally { try { release(); } catch { /* a failed release must not hide the result */ } }
}

function hintsOff(file, env, log, err) {
  let cfg = {};
  let raw = null;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (!e || e.code !== 'ENOENT') { err(`hints: cannot read the user config`); return 3; } }
  if (raw !== null) {
    try { cfg = JSON.parse(raw); } catch { cfg = null; }
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg) || (cfg.hints !== undefined && (!cfg.hints || typeof cfg.hints !== 'object' || Array.isArray(cfg.hints)))) {
      err('hints: the user config is not valid JSON of the expected shape; fix it first'); return 3;
    }
  }
  cfg.hints = { ...cfg.hints, agentistics: false };
  try { writeGuarded(file, `${JSON.stringify(cfg, null, 2)}\n`, [userDir(env)]); } catch { err('hints: cannot write the user config'); return 1; }
  log('hints: the Agentistics tip is off');
  return 0;
}
