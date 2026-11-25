// Shared read-only role registry helpers (Spec 004, 024), imported by `scripts/role.mjs` and `scripts/status.mjs`.
import fs from 'node:fs';
import path from 'node:path';
import { readUserConfig } from './common-workspace.mjs';
import { wsPath } from './paths.mjs';

export const ROLES = ['manager', 'leader', 'worker', 'cortex'];
export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function readRoleRecord(ws, id) {
  const f = path.join(wsPath(ws, 'roles'), `${id}.json`);
  if (!fs.existsSync(f)) return null;
  const r = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (!r || !ROLES.includes(r.role)) throw new Error('shape');
  return r;
}

export function allRoleRecords(ws) {
  let names = [];
  try { names = fs.readdirSync(wsPath(ws, 'roles')).filter((n) => n.endsWith('.json')).sort(); } catch {}
  const out = [];
  for (const n of names) {
    const id = n.slice(0, -5);
    if (!ID_RE.test(id)) continue;
    try { const r = readRoleRecord(ws, id); if (r) out.push(r); } catch {}
  }
  return out;
}

export function resolveSessionId({ explicit, env = process.env, userCfg = null, mode = 'auto' } = {}) {
  if (explicit) return explicit;
  if (env.AIPEX_SESSION_ID) return env.AIPEX_SESSION_ID;
  const cfg = userCfg || readUserConfig(env);
  const names = [].concat(cfg.sessionIdEnv || []).filter((n) => typeof n === 'string' && n);
  for (const n of names) if (env[n]) return env[n];
  if (env.AGENTOP_MANAGED_ID && mode !== 'off') return env.AGENTOP_MANAGED_ID;
  return '';
}
