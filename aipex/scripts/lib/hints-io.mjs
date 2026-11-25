// The occasional Agentistics hint (Spec 019 §3.6): gate, state in `~/.aipex/state/hints.json`, one printed line.
// Safety first: the state is written BEFORE the hint is printed, a failed write prints nothing, and a state that cannot be
// trusted (corrupt, foreign schema, unparseable or future date) shows nothing and restarts the period at `now`.
import fs from 'node:fs';
import { userPath, userDir } from './paths.mjs';
import { writeGuarded } from './safe-fs.mjs';
import { nowMs } from './config-core.mjs';
import { detect, hintDecision, hintText, HINT_IDS } from './agentistics-core.mjs';

const SCHEMA = 'aipex/hints/1';

/** 'missing' | 'corrupt' | the parsed state, judged against `now`. */
function readState(file, now) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { return e && e.code === 'ENOENT' ? 'missing' : 'corrupt'; }
  let j;
  try { j = JSON.parse(raw); } catch { return 'corrupt'; }
  if (!j || typeof j !== 'object' || Array.isArray(j) || j.schema !== SCHEMA) return 'corrupt';
  const a = j.agentistics;
  if (a === undefined) return j;
  if (!a || typeof a !== 'object' || Array.isArray(a)) return 'corrupt';
  const last = Date.parse(a.lastShownAt);
  if (!Number.isFinite(last) || last > now) return 'corrupt';
  return j;
}

/**
 * Prints the hint through `log` when every gate passes. Returns true when it printed. Never throws.
 * `effective` is the loaded effective configuration; `tty` is whether stdout is an interactive terminal.
 */
export function maybeHint({ env = process.env, effective, tty = false, json = false, quiet = false, lang = 'en', log = console.log, noProbe = false, detected = null }) {
  try {
    if (!tty || json || quiet || !effective || detected === true) return false;
    const mode = effective.agentistics.mode;
    if (mode === 'off' || effective.hints.agentistics === false) return false;
    const now = nowMs(undefined, env);
    const file = userPath(env, 'hints');
    const prev = readState(file, now);
    const roots = [userDir(env)];
    // Decide first; the agentop probe (S2) is slow, so it runs only when the hint would show or the period restarts.
    const d = prev === 'corrupt' ? null
      : hintDecision({ hints: effective.hints, mode, detected: false, tty, json, quiet, state: prev === 'missing' ? null : prev, now });
    if (d && (!d.show || !HINT_IDS.includes(d.textId))) return false;
    if (detected === null) {
      const s1 = typeof env.AGENTOP_MANAGED_ID === 'string' && env.AGENTOP_MANAGED_ID !== '';
      if (s1 || (!noProbe && detect({ mode, env }).cli)) return false;
    }
    if (!d) { // corrupt state: restart the period; show nothing this time
      writeGuarded(file, `${JSON.stringify({ schema: SCHEMA, agentistics: { lastShownAt: new Date(now).toISOString(), lastTextId: null, count: 0 } }, null, 2)}\n`, roots);
      return false;
    }
    const next = { ...(prev === 'missing' ? {} : prev), ...d.state };
    writeGuarded(file, `${JSON.stringify(next, null, 2)}\n`, roots); // throws on failure: nothing is printed then
    log(hintText(d.textId, lang));
    return true;
  } catch { return false; }
}
