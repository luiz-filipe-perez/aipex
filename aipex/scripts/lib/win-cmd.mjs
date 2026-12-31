// Spec 019 §3.2 and 046: on Windows a CLI installed by a package manager is often a `.cmd` shim, which Node starts only
// through the shell (and `spawn` finds `.exe` only). Elsewhere the command is returned unchanged and no shell is used.
import fs from 'node:fs';
import path from 'node:path';

const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
// Only what AIPEx itself passes (fixed words and flags): nothing cmd.exe would read as syntax.
const SAFE_ARG = /^[\w.:=/@-]+$/;

/** The `.exe`, `.cmd` or `.bat` that `name` means on the Windows PATH of `env` (absolute folders only), or null. */
export function findWinCommand(name, env) {
  for (const raw of String(env.PATH || env.Path || '').split(';')) {
    const dir = raw.replace(/^"|"$/g, '');
    if (!dir || !path.isAbsolute(dir)) continue;
    for (const ext of ['.exe', '.cmd', '.bat']) {
      const f = path.join(dir, name + ext);
      if (isFile(f)) return f;
    }
  }
  return null;
}

/** `{ file, args, shell }` to pass to spawnSync/execFileSync. A shim whose path or arguments cmd.exe could misread is left unresolved. */
export function commandFor(cmd, args, env = process.env, platform = process.platform) {
  const plain = { file: cmd, args, shell: false };
  if (platform !== 'win32') return plain;
  const f = findWinCommand(cmd, env);
  if (!f) return plain;
  if (/\.exe$/i.test(f)) return { file: f, args, shell: false };
  if (/["%\r\n]/.test(f) || !args.every((a) => SAFE_ARG.test(a))) return plain;
  return { file: [`"${f}"`, ...args].join(' '), args: [], shell: true };
}
