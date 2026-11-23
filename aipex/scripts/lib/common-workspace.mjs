// Shared helpers: workspace detection and atomic JSON write.
import fs from 'node:fs';
import path from 'node:path';

export function findWorkspace(env = process.env, cwd = process.cwd()) {
  if (env.AIPE_MOD_WORKSPACE) return path.resolve(env.AIPE_MOD_WORKSPACE);
  let dir = path.resolve(cwd);
  for (;;) {
    try {
      if (fs.statSync(path.join(dir, '.aipe')).isDirectory()) return dir;
    } catch {}
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return path.resolve(env.CLAUDE_PROJECT_DIR || cwd);
}

export function atomicWriteJson(file, data) {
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
