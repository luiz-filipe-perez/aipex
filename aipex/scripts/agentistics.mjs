// `aipex agentistics handoff --session NEW --from OLD [--status | --ack <step> --result ok|failed [--code <c>] | --retry <step>]`
// The handoff step engine of the Agentistics adapter (Spec 018 §3.5-3.7, Spec 019 §3.3; owner decision D10).
// It exists only behind the 019 detector; without Agentistics it applies the core `inherit` and warns AGENTISTICS_ABSENT.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findWorkspace, atomicWriteJson } from './lib/common-workspace.mjs';
import { wsPath } from './lib/paths.mjs';
import { loadEffectiveConfig } from './lib/config-core.mjs';
import { detect, probeAgentop } from './lib/agentistics-core.mjs';
import { runTerminals, startBackground, backgroundDelay, waitMs, renderText } from './lib/terminals-core.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';
import { buildPlan, ack, retry, storeOf, nextStep, isComplete, closeAllowed, report, StepError, CODE_RE } from './lib/handoff-core.mjs';

const ROLE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'role.mjs');
const METHOD = 'method/leadership-handoff.md';
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const USAGE = 'usage: aipex agentistics terminals [--fix] [--json] [--background] | aipex agentistics handoff --session NEW --from OLD [--status | --ack <step> --result ok|failed [--code <code>] [--readback <json>] | --retry <step>]';
const VALUED = new Set(['session', 'from', 'ack', 'result', 'code', 'retry', 'readback']);

const err = (id, message, hint = '') => ({ id, key: null, message_en: message, message_pt: message, message_es: message, hint });

function parse(argv) {
  const [sub, ...rest] = argv;
  if (sub !== 'handoff') throw new StepError('USAGE', USAGE);
  const o = {};
  for (let i = 0; i < rest.length; i++) {
    const k = rest[i].startsWith('--') ? rest[i].slice(2) : null;
    if (k === 'status') { o.status = true; continue; }
    if (!VALUED.has(k) || rest[i + 1] === undefined) throw new StepError('USAGE', USAGE);
    o[k] = rest[++i];
  }
  if ([o.status, o.ack, o.retry].filter(Boolean).length > 1) throw new StepError('USAGE', USAGE);
  if (o.ack && !['ok', 'failed'].includes(o.result)) throw new StepError('USAGE', '--ack needs --result ok|failed');
  if (!o.ack && (o.result || o.code || o.readback)) throw new StepError('USAGE', USAGE);
  if (o.code && !CODE_RE.test(o.code)) throw new StepError('USAGE', `bad --code: ${o.code}`);
  for (const f of ['session', 'from']) if (o[f] !== undefined && !ID_RE.test(o[f])) throw new StepError('USAGE', `--${f} missing or invalid`);
  return o;
}

const recordFile = (ws, id) => path.join(wsPath(ws, 'roles'), `${id}.json`);
function readRecord(ws, id) {
  try { return JSON.parse(fs.readFileSync(recordFile(ws, id), 'utf8')); } catch { return null; }
}

function coreInherit(ws, env, to, from) {
  const r = spawnSync(process.execPath, [ROLE, 'inherit', '--session', to, '--from', from],
    { cwd: ws, env: { ...env, AIPEX_WORKSPACE: ws }, encoding: 'utf8' });
  try { return { exit: r.status, env: JSON.parse(r.stdout) }; } catch { throw new StepError('ERROR', `core inherit failed: ${r.stderr.trim()}`, 1); }
}

const TERMINALS_USAGE = 'usage: aipex agentistics terminals [--fix] [--json] [--background]';

/**
 * `aipex agentistics terminals` (Spec 048): lists live sessions of AIPEx projects that came back without a terminal and, with `--fix`,
 * attaches them. `--from-hook` is the SessionStart entry: silent, always exit 0, needs AGENTOP_MANAGED_ID and keepTerminals on.
 * `--after-ms N` is internal: the detached child of `--background` waits N ms, then repairs.
 */
function terminalsCli(argv, { log, err: errOut, env }) {
  const o = { fix: false, json: false, background: false, hook: false, afterMs: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--fix') o.fix = true;
    else if (a === '--json') o.json = true;
    else if (a === '--background') o.background = true;
    else if (a === '--from-hook') o.hook = true;
    else if (a === '--after-ms' && /^\d{1,6}$/.test(argv[i + 1] || '')) o.afterMs = Number(argv[++i]);
    else { errOut(TERMINALS_USAGE); return o.hook ? 0 : 2; }
  }
  if (o.hook) { // never blocks, never fails, never prints: it must not pollute the session context
    try {
      if (!env.AGENTOP_MANAGED_ID) return 0;
      let on = true;
      try {
        const c = loadEffectiveConfig({ workspace: findWorkspace(env), env });
        if (c.ok) on = c.effective.agentistics.keepTerminals !== false && c.effective.agentistics.mode !== 'off';
      } catch { /* a broken config keeps the default */ }
      if (on) startBackground(env, backgroundDelay(env));
    } catch { /* swallowed on purpose */ }
    return 0;
  }
  if (o.background) { startBackground(env, backgroundDelay(env)); return 0; }
  if (o.afterMs !== null) waitMs(o.afterMs);
  const r = runTerminals({ fix: o.fix || o.afterMs !== null, env });
  if (o.json) log(JSON.stringify({ ok: true, command: 'agentistics.terminals', schemaVersion: 1, data: r.data, warnings: r.warnings, errors: [], needsApproval: null }, null, 2));
  else log(renderText(r.data, r.warnings, envLang(env)));
  return r.exit;
}

/** Runs the command; returns the exit code. Output: one Spec 012 envelope on stdout (`log`), human text on `err`. */
export function cli(argv, { log = console.log, err: errOut = console.error, env = process.env } = {}) {
  const print = ({ data = null, warnings = [], errors = [], needsApproval = null }) => log(JSON.stringify(
    { ok: !errors.length, command: 'agentistics.handoff', schemaVersion: 1, data, warnings, errors, needsApproval }, null, 2));
  if (argv[0] === 'terminals') return terminalsCli(argv.slice(1), { log, err: errOut, env });
  try {
    const o = parse(argv);
    o.session = o.session || env.AGENTOP_MANAGED_ID;
    if (!o.session || !o.from || !ID_RE.test(o.session)) throw new StepError('USAGE', USAGE);
    const ws = findWorkspace(env);
    if (!ws) throw new StepError('NO_WORKSPACE', 'no AIPe workspace found (no .aipe/ directory; set AIPEX_WORKSPACE)', 3);
    let mode = 'off';
    try { const c = loadEffectiveConfig({ workspace: ws, env }); if (c.ok) mode = c.effective.agentistics.mode; } catch {}
    const det = detect({ mode, env, probe: () => probeAgentop(env, { cwd: ws }) });
    const warnings = [...det.warnings];

    if (!det.cli) { // 018 §3.5: degrade, never break
      warnings.push({ id: 'AGENTISTICS_ABSENT', message: `Agentistics not detected: core inherit only, no steps; follow ${METHOD}` });
      if (o.status) { print({ data: { method: METHOD }, warnings }); return 0; }
      const core = coreInherit(ws, env, o.session, o.from);
      print({ ...core.env, warnings: [...warnings, ...core.env.warnings] });
      return core.exit;
    }

    let local = [];
    let subs = [];
    let coreWarnings = [];
    if (!o.status) {
      const core = coreInherit(ws, env, o.session, o.from);
      if (core.exit !== 0) { print({ ...core.env, warnings: [...warnings, ...core.env.warnings] }); return core.exit; }
      ({ local, subordinates: subs } = core.env.data);
      coreWarnings = core.env.warnings;
    }
    const rec = readRecord(ws, o.session);
    if (!rec || !rec.inherited || rec.inherited.from !== o.from) {
      throw new StepError('HANDOFF_NOT_STARTED', `no handoff from ${o.from} to ${o.session}; run without --status first`, 4);
    }
    const stored = rec.inherited.steps || {};
    if (o.status) subs = Object.keys(stored).filter((k) => k.startsWith('adopt:')).map((k) => ({ id: k.slice(6), role: (readRecord(ws, k.slice(6)) || {}).role || null, live: null }));
    const steps = buildPlan({ from: o.from, to: o.session, role: rec.role, task: rec.task, subs, stored });
    const now = new Date(env.AIPEX_NOW || Date.now()).toISOString();
    let readback = null;
    try { readback = o.readback ? JSON.parse(o.readback) : null; } catch { /* ROLE_UNVERIFIED in ack */ }
    const ackWarnings = o.ack ? ack(steps, o.ack, o.result, o.code, now, readback) : [];
    warnings.push(...ackWarnings);
    if (o.retry) warnings.push(...retry(steps, o.retry, now));

    const inherited = { ...rec.inherited, transport: 'agentistics', steps: storeOf(steps) };
    if (!o.status && JSON.stringify(inherited) !== JSON.stringify(rec.inherited)) {
      atomicWriteJson(recordFile(ws, o.session), { ...rec, inherited }, [ws]);
    }
    const r = report(steps);
    const handoff = { from: o.from, to: o.session, role: rec.role, product: rec.product || '', front: rec.front || '',
      superior: rec.superior || '', transport: 'agentistics' };
    if (rec.task) handoff.task = rec.task;
    if (rec.handoffDoc) handoff.handoffDoc = rec.handoffDoc;
    const next = nextStep(steps);
    const data = { handoff, local, subordinates: subs, steps: steps.map(({ retried, ...s }) => s), next,
      complete: isComplete(steps), closeAllowed: closeAllowed(steps), method: METHOD };
    print({ data, warnings: [...warnings, ...coreWarnings, ...r.warnings], needsApproval: r.needsApproval });
    const verifyFail = ackWarnings.some((w) => ['ROLE_MISMATCH', 'ROLE_UNVERIFIED', 'CLOSE_UNVERIFIED', 'PREDECESSOR_ALIVE'].includes(w.id));
    errOut(`handoff ${o.from} -> ${o.session}: ${data.complete ? 'complete' : `next ${next || '(retry or decide)'}`}`);
    return verifyFail ? 3 : 0;
  } catch (e) {
    const se = e instanceof StepError ? e : new StepError('ERROR', e.message, 1);
    errOut(`agentistics: ${se.message}`);
    const needs = se.exit === 5 ? { id: se.id, summary: se.message, raisesSpend: false, raisesPermissiveness: false } : null;
    print({ errors: [err(se.id, se.message)], needsApproval: needs });
    return se.exit;
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) process.exitCode = cli(process.argv.slice(2));
