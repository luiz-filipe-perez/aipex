// Temp user dir and workspace for configuration tests. Not a test file itself.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { userPath, wsPath, aipeDir } from '../scripts/lib/paths.mjs';

/** `files` maps 'user:<row>' / 'ws:<row>' (Spec 015 row names) to a JSON value or raw text. */
export function setup(files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aipex-cfg-'));
  const ws = path.join(root, 'ws');
  fs.mkdirSync(aipeDir(ws), { recursive: true });
  const env = { AIPEX_HOME: path.join(root, 'home'), HOME: path.join(root, 'h'), USERPROFILE: path.join(root, 'h') };
  for (const [k, v] of Object.entries(files)) {
    const [layer, name] = k.split(':');
    const f = layer === 'ws' ? wsPath(ws, name) : userPath(env, name);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, (key, x) => (key === 'workspace' && x === 'ws-1' ? fs.realpathSync(ws) : x))); // an override scope is a real path (B7)
  }
  return { root, ws, env };
}
