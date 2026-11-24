// Shared helpers: workspace detection, user config and atomic JSON write.
import fs from 'node:fs';
import path from 'node:path';
import { aipeDir, userPath, assertWritable } from './paths.mjs';

export { stateDir, userDir } from './paths.mjs';

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

function climb(start) {
  let dir = path.resolve(start);
  for (;;) {
    if (isDir(aipeDir(dir))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/**
 * Finds the AIPe workspace (a folder holding `.aipe/`) or returns null.
 * Order: AIPEX_WORKSPACE, then upwards from CLAUDE_PROJECT_DIR, then upwards from cwd.
 */
export function findWorkspace(env = process.env, cwd = process.cwd()) {
  if (env.AIPEX_WORKSPACE) {
    const w = path.resolve(env.AIPEX_WORKSPACE);
    return isDir(aipeDir(w)) ? w : null;
  }
  if (env.CLAUDE_PROJECT_DIR) {
    const w = climb(env.CLAUDE_PROJECT_DIR);
    if (w) return w;
  }
  return climb(cwd);
}

/** User-level config. Never read from a workspace: it is what may run commands. */
export function readUserConfig(env = process.env) {
  try {
    const c = JSON.parse(fs.readFileSync(userPath(env, 'config'), 'utf8'));
    return c && typeof c === 'object' ? c : {};
  } catch {
    return {};
  }
}

export function atomicWriteJson(file, data) {
  assertWritable(file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    throw e;
  }
}
