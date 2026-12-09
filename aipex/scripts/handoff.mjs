#!/usr/bin/env node
// Durable handoff packet CLI (`aipex handoff save|show|check|claim|resume|auto`, Spec 018 §3.9-3.10).
import { SchemaNewerError, assertNotNewer } from './lib/state-schema.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findWorkspace, atomicWriteJson } from './lib/common-workspace.mjs';
import { wsPath } from './lib/paths.mjs';
import { writeGuarded, acquireLock, readRegularIn } from './lib/safe-fs.mjs';
import { loadEffectiveConfig } from './lib/config-core.mjs';
import { detect, probeAgentop, liveFromSessions } from './lib/agentistics-core.mjs';
import {
  PACKET_SCHEMA, ID_RE, PacketError, createPacket, claimPacket,
  checkElection, detectGitDrift, renderMarkdown, buildResumeBrief,
} from './lib/handoff-packet-core.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROLE_SCRIPT = path.join(HERE, 'role.mjs');
const AGENTISTICS_SCRIPT = path.join(HERE, 'agentistics.mjs');
const USAGE = 'usage: aipex handoff <save|show|check|claim|resume|auto> [options] [--json]';

const errItem = (id, message, hint = '', messagePt = message, extra = {}) => ({ id, key: null, message_en: message, message_pt: messagePt, message_es: message, hint, ...extra });

const FLAGS = new Set(['json', 'render-md', 'autonomous', 'limit-blocked', 'no-inherit']);
const MULTI = new Set(['done', 'in-progress', 'blocker', 'trap', 'decision', 'verify', 'auth', 'defer', 'leads', 'queue', 'subagent', 'background-task']);
const VALUED = new Set([
  'id', 'kind', 'reason', 'from-session', 'from-harness', 'from-model', 'from-account',
  'session', 'harness', 'model', 'account', 'product', 'front', 'role', 'task', 'subtask',
  'summary', 'next', 'until', 'limit-window', 'limit-pct', 'limit-reset', 'limit-note',
  'return-to', 'group', 'switch-mode', 'input', 'state',
]);

function parseArgs(argv) {
  const [sub, ...rest] = argv;
  if (!sub || !['save', 'show', 'check', 'claim', 'resume', 'auto'].includes(sub)) {
    throw new PacketError('USAGE', USAGE, 2);
  }
  const o = { sub };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('--')) throw new PacketError('USAGE', `unexpected argument: ${a}`, 2);
    const k = a.slice(2);
    if (FLAGS.has(k)) { o[k] = true; continue; }
    if (!VALUED.has(k) && !MULTI.has(k)) throw new PacketError('USAGE', `unknown flag: --${k}`, 2);
    const v = rest[++i];
    if (v === undefined) throw new PacketError('USAGE', `missing value for --${k}`, 2);
    if (MULTI.has(k)) {
      if (!o[k]) o[k] = [];
      o[k].push(v);
    } else {
      o[k] = v;
    }
  }
  return o;
}

const packetPath = (ws, id) => path.join(wsPath(ws, 'handoffs'), `${id}.json`);
const mdPath = (ws, id) => path.join(wsPath(ws, 'handoffs'), `${id}.md`);
const lockPath = (ws, id) => path.join(wsPath(ws, 'handoffs'), `${id}.lock`);

function readJson(file) {
  let j;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  return assertNotNewer(j, path.basename(file));
}

function captureGit(ws) {
  const git = (args) => execFileSync('git', ['-C', ws, ...args], {
    encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
  try {
    const top = git(['rev-parse', '--show-toplevel']);
    const head = git(['rev-parse', '--short', 'HEAD']);
    const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
    const dirty = git(['status', '--porcelain']).length > 0;
    return { branch, head, worktree: top, dirty };
  } catch {
    return null;
  }
}

function readSubordinates(ws, leaderSession) {
  if (!leaderSession) return [];
  const dir = wsPath(ws, 'roles');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort(); } catch { return []; }
  const out = [];
  for (const f of files) {
    const r = readJson(path.join(dir, f));
    if (r && r.superior === leaderSession && !r.replaced_by) {
      out.push({ id: r.id, role: r.role || 'worker' });
    }
  }
  return out;
}

function hasRoleRecord(ws, session) {
  if (!session) return false;
  return fs.existsSync(path.join(wsPath(ws, 'roles'), `${session}.json`));
}

// Claim lock (018 §3.9): the shared protocol of `acquireLock` in safe-fs.mjs; a stale lock is broken only when tied to it.
function withClaimLock(ws, id, nowMs, fn) {
  const file = lockPath(ws, id);
  const release = acquireLock(file, [ws], { at: nowMs });
  if (!release) {
    throw new PacketError('CLAIM_LOCKED', `another process holds the lock for packet "${id}": ${file}; retry when it ends`, 9,
      `outro processo segura a trava do pacote "${id}": ${file}; tente de novo quando ele terminar`);
  }
  try { return fn(); } finally { release(); }
}

function runSubscript(script, args, ws, env) {
  const r = spawnSync(process.execPath, [script, ...args], {
    cwd: ws,
    env: { ...env, AIPEX_WORKSPACE: ws },
    encoding: 'utf8',
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch {}
  return { exit: r.status, json, stderr: (r.stderr || '').trim() };
}

function readInputJson(spec, ws) {
  if (spec === undefined) return {};
  if (!spec) throw new PacketError('INVALID_INPUT', '--input path cannot be empty', 2);
  let raw;
  try {
    raw = spec === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(path.resolve(ws, spec), 'utf8');
  } catch (e) {
    throw new PacketError('INVALID_INPUT', `cannot read --input: ${e.message}`, 2);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new PacketError('INVALID_INPUT', 'invalid JSON in --input', 2);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new PacketError('INVALID_INPUT', '--input must contain a JSON object', 2);
  }
  return parsed;
}

function adapterMode(ws, env) {
  try {
    const c = loadEffectiveConfig({ workspace: ws, env });
    return c.ok ? c.effective.agentistics.mode : 'off';
  } catch { return 'off'; }
}

const MAX_INPUT_FILE_BYTES = 1024 * 1024;

function resolveTextOrFile(val, ws, label) {
  if (val == null) return { text: null, fromFile: false };
  const resolved = path.resolve(ws, val);
  let exists = false;
  try { fs.lstatSync(resolved); exists = true; } catch {}
  if (!exists) return { text: String(val), fromFile: false };
  try {
    return { text: readRegularIn(resolved, ws, { maxBytes: MAX_INPUT_FILE_BYTES }), fromFile: true };
  } catch (e) {
    throw new PacketError('INVALID_INPUT', `invalid --${label} file: ${e.message}`, 2);
  }
}

function parseQueueValues(rawList, ws) {
  if (!rawList || !rawList.length) return [];
  const items = [];
  for (const raw of rawList) {
    const { text, fromFile } = resolveTextOrFile(raw, ws, 'queue');
    if (fromFile) {
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) {
          for (const x of parsed) if (x != null && String(x).trim()) items.push(String(x).trim());
          continue;
        }
      } catch {}
    }
    for (const line of String(text).split(/\r?\n/)) {
      const t = line.trim();
      if (t) items.push(t);
    }
  }
  return items;
}

function collectLiveWorkers(ws, fromSession, env) {
  const registrySubs = readSubordinates(ws, fromSession);
  const mode = adapterMode(ws, env);
  const sessions = mode !== 'off' ? probeAgentop(env, { cwd: ws }) : null;
  const det = detect({ mode, env, probe: () => sessions });
  const liveSet = sessions ? liveFromSessions(sessions) : null;
  const liveWorkers = [];
  const seen = new Set();
  for (const s of registrySubs) {
    if (liveSet && !liveSet.has(s.id)) continue;
    seen.add(s.id);
    liveWorkers.push({ id: s.id, role: s.role, live: liveSet ? true : null, source: 'registry' });
  }
  if (sessions) {
    for (const s of sessions) {
      if (s.status !== 'running') continue;
      if (fromSession && s.id === fromSession) continue;
      if (seen.has(s.id)) continue;
      if (s.parent && fromSession && s.parent !== fromSession) continue;
      seen.add(s.id);
      liveWorkers.push({ id: s.id, role: s.role || 'worker', live: true, source: 'agentistics' });
    }
  }
  return { liveWorkers, det };
}

function savePacket(o, ws, env, nowIso, { defaultId = null, subordinatesOverride = null, summaryOverride = null, queue = null } = {}) {
  const base = o.input !== undefined ? readInputJson(o.input, ws) : {};
  let limitPct;
  if (o['limit-pct'] !== undefined) {
    const rawPct = String(o['limit-pct']).trim();
    limitPct = rawPct === '' ? NaN : Number(rawPct);
    if (!Number.isFinite(limitPct) || limitPct < 0 || limitPct > 100) {
      throw new PacketError('INVALID_LIMIT_PCT', '--limit-pct must be a number between 0 and 100', 2);
    }
  }
  const fromSession = o['from-session'] ?? base.from?.session ?? env.AIPEX_SESSION_ID ?? env.AGENTOP_MANAGED_ID ?? null;
  const kind = o.kind ?? base.kind ?? 'leader';
  const subs = subordinatesOverride ?? base.subordinates ?? (['leader', 'manager'].includes(kind) ? readSubordinates(ws, fromSession) : []);
  const leads = o.leads ? o.leads.flatMap((x) => x.split(',').map((s) => s.trim()).filter(Boolean)) : base.agentistics?.leads;
  const input = {
    ...base,
    id: o.id ?? base.id ?? defaultId,
    kind,
    reason: o.reason ?? base.reason ?? 'manual',
    from: {
      session: fromSession,
      harness: o['from-harness'] ?? base.from?.harness ?? null,
      model: o['from-model'] ?? base.from?.model ?? null,
      accountRef: o['from-account'] ?? base.from?.accountRef ?? null,
    },
    limit: {
      ...(base.limit || {}),
      ...(o['limit-window'] !== undefined ? { window: o['limit-window'] } : {}),
      ...(limitPct !== undefined ? { usedPct: limitPct } : {}),
      ...(o['limit-reset'] !== undefined ? { resetAt: o['limit-reset'] } : {}),
      ...(o['limit-blocked'] ? { blocked: true } : {}),
      ...(o['return-to'] !== undefined ? { returnTo: o['return-to'] } : {}),
      ...(o['limit-note'] !== undefined ? { note: o['limit-note'] } : {}),
    },
    git: base.git !== undefined ? base.git : captureGit(ws),
    work: {
      ...(base.work || {}),
      ...(o.product !== undefined ? { product: o.product } : {}),
      ...(o.front !== undefined ? { front: o.front } : {}),
      ...(o.task !== undefined ? { task: o.task } : {}),
      ...(o.subtask !== undefined ? { subtask: o.subtask } : {}),
      ...(o.summary !== undefined ? { summary: o.summary } : summaryOverride !== null ? { summary: summaryOverride } : {}),
      ...(o.next !== undefined ? { next: o.next } : {}),
      ...(o.done ? { done: o.done } : {}),
      ...(o['in-progress'] ? { inProgress: o['in-progress'] } : {}),
      ...(o.blocker ? { blockers: o.blocker } : {}),
      ...(o.trap ? { traps: o.trap } : {}),
      ...(o.decision ? { decisions: o.decision } : {}),
      ...(o.verify ? { verification: o.verify } : {}),
      ...(o.subagent ? { subagents: o.subagent } : {}),
      ...(o['background-task'] ? { backgroundTasks: o['background-task'] } : {}),
      ...(queue && queue.length ? { queue } : {}),
    },
    governance: {
      ...(base.governance || {}),
      ...(o.autonomous ? { autonomous: true } : {}),
      ...(o.until !== undefined ? { until: o.until } : {}),
      ...(o.auth ? { authorizations: o.auth } : {}),
      ...(o.defer ? { deferred: o.defer } : {}),
    },
    subordinates: subs,
    agentistics: {
      ...(base.agentistics || {}),
      ...(o.group !== undefined ? { group: o.group } : {}),
      ...(leads !== undefined ? { leads } : {}),
      ...(o['switch-mode'] !== undefined ? { switchMode: o['switch-mode'] } : {}),
    },
  };
  const packet = createPacket(input, nowIso);
  const file = packetPath(ws, packet.id);
  atomicWriteJson(file, packet, [ws]);
  let mdFile = null;
  if (o['render-md']) {
    mdFile = mdPath(ws, packet.id);
    writeGuarded(mdFile, renderMarkdown(packet), [ws]);
  }
  return { packet, path: file, ...(mdFile ? { mdPath: mdFile } : {}) };
}

/** Runs `aipex handoff <subcommand>`; returns exit code. */
export function cli(argv, { log = console.log, err = console.error, env = process.env } = {}) {
  let asJson = argv.includes('--json');
  const print = (sub, { data = null, warnings = [], errors = [], needsApproval = null }) => {
    if (asJson) {
      log(JSON.stringify({ ok: !errors.length, command: `handoff.${sub}`, schemaVersion: 1, data, warnings, errors, needsApproval }, null, 2));
    } else if (data && !errors.length) {
      log(typeof data === 'string' ? data : JSON.stringify(data, null, 2));
    }
  };

  let sub = 'unknown';
  try {
    const o = parseArgs(argv);
    sub = o.sub;
    asJson = Boolean(o.json);
    const ws = findWorkspace(env);
    if (!ws) throw new PacketError('NO_WORKSPACE', 'no AIPe workspace found (no .aipe/ directory; set AIPEX_WORKSPACE)', 3);
    const nowMs = env.AIPEX_NOW ? Date.parse(env.AIPEX_NOW) : Date.now();
    const nowIso = new Date(nowMs).toISOString();

    if (sub === 'save') {
      const saved = savePacket(o, ws, env, nowIso);
      print(sub, { data: saved });
      return 0;
    }

    if (sub === 'auto') {
      const fromSession = o['from-session'] ?? env.AIPEX_SESSION_ID ?? env.AGENTOP_MANAGED_ID ?? null;
      const queue = parseQueueValues(o.queue, ws);
      const stateRes = o.state !== undefined ? resolveTextOrFile(o.state, ws, 'state') : { text: null };
      const stateText = stateRes.text !== null ? stateRes.text.trim() : null;
      const { liveWorkers, det } = collectLiveWorkers(ws, fromSession, env);
      const saved = savePacket(o, ws, env, nowIso, {
        defaultId: `auto-${nowMs}`,
        subordinatesOverride: liveWorkers.map(({ id, role, live }) => ({ id, role, ...(live !== null ? { live } : {}) })),
        summaryOverride: stateText,
        queue,
      });
      const successorCommand = `aipex handoff resume --id ${saved.packet.id} --session <NEW>`;
      const successorLine = `${successorCommand} (packet: ${saved.path})`;
      if (asJson) {
        print(sub, {
          data: {
            ...saved,
            liveWorkers,
            queue,
            state: saved.packet.work.summary,
            successorCommand,
            successorLine,
            agentistics: { active: det.active, cli: det.cli },
          },
          warnings: det.warnings,
        });
      } else {
        print(sub, { data: successorLine });
      }
      return 0;
    }

    if (sub === 'show') {
      if (!o.id || !ID_RE.test(o.id)) throw new PacketError('INVALID_ID', '--id is required and must be valid', 2);
      const packet = readJson(packetPath(ws, o.id));
      if (!packet || packet.schema !== PACKET_SCHEMA) throw new PacketError('PACKET_NOT_FOUND', `handoff packet "${o.id}" not found`, 4);
      const drift = detectGitDrift(packet.git, captureGit(ws));
      print(sub, { data: { packet, gitDrift: drift }, warnings: drift });
      return 0;
    }

    if (sub === 'check') {
      const dir = wsPath(ws, 'handoffs');
      let files = [];
      try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort(); } catch {}
      const packets = files.map((f) => readJson(path.join(dir, f))).filter(Boolean);
      const result = checkElection(packets, { id: o.id, product: o.product, front: o.front, role: o.role, nowMs });
      print(sub, { data: result });
      return 0;
    }

    if (sub === 'claim') {
      if (!o.id || !ID_RE.test(o.id)) throw new PacketError('INVALID_ID', '--id is required and must be valid', 2);
      const target = {
        session: o.session || env.AIPEX_SESSION_ID || env.AGENTOP_MANAGED_ID || '',
        harness: o.harness || null,
        model: o.model || null,
        accountRef: o.account || null,
      };
      const res = withClaimLock(ws, o.id, nowMs, () => {
        const file = packetPath(ws, o.id);
        const packet = readJson(file);
        if (!packet || packet.schema !== PACKET_SCHEMA) throw new PacketError('PACKET_NOT_FOUND', `handoff packet "${o.id}" not found`, 4);
        const claimed = claimPacket(packet, target, nowIso);
        if (!claimed.idempotent) atomicWriteJson(file, claimed.packet, [ws]);
        return claimed;
      });
      print(sub, { data: { packet: res.packet, idempotent: res.idempotent } });
      return 0;
    }

    if (sub === 'resume') {
      if (!o.id || !ID_RE.test(o.id)) throw new PacketError('INVALID_ID', '--id is required and must be valid', 2);
      const target = {
        session: o.session || env.AIPEX_SESSION_ID || env.AGENTOP_MANAGED_ID || '',
        harness: o.harness || null,
        model: o.model || null,
        accountRef: o.account || null,
      };
      const { packet: claimedPacket, idempotent } = withClaimLock(ws, o.id, nowMs, () => {
        const file = packetPath(ws, o.id);
        const packet = readJson(file);
        if (!packet || packet.schema !== PACKET_SCHEMA) throw new PacketError('PACKET_NOT_FOUND', `handoff packet "${o.id}" not found`, 4);
        const claimed = claimPacket(packet, target, nowIso);
        const nextPacket = {
          ...claimed.packet,
          status: 'resumed',
          updatedAt: claimed.idempotent && claimed.packet.status === 'resumed' ? claimed.packet.updatedAt : nowIso,
          to: {
            ...claimed.packet.to,
            resumedAt: claimed.packet.to.resumedAt || nowIso,
          },
        };
        if (!claimed.idempotent || claimed.packet.status !== 'resumed') {
          atomicWriteJson(file, nextPacket, [ws]);
        }
        return { packet: nextPacket, idempotent: claimed.idempotent && claimed.packet.status === 'resumed' };
      });

      const drift = detectGitDrift(claimedPacket.git, captureGit(ws));
      const mode = adapterMode(ws, env);
      const det = detect({ mode, env, probe: () => probeAgentop(env, { cwd: ws }) });

      let coreInherit = null;
      let adapterPlan = null;
      const warnings = [...drift, ...det.warnings];
      const canInherit = !o['no-inherit']
        && ['leader', 'manager'].includes(claimedPacket.kind)
        && claimedPacket.from?.session
        && hasRoleRecord(ws, claimedPacket.from.session);

      if (canInherit) {
        if (det.cli) {
          const r = runSubscript(AGENTISTICS_SCRIPT, ['handoff', '--session', target.session, '--from', claimedPacket.from.session], ws, env);
          if (r.json?.data) {
            adapterPlan = r.json.data;
            if (Array.isArray(r.json.warnings)) warnings.push(...r.json.warnings);
          }
          if (r.exit !== 0 && r.json?.errors?.length) {
            warnings.push({ id: 'INHERIT_WARNING', message: r.json.errors.map((e) => e.message_en).join('; ') });
          }
        } else {
          const r = runSubscript(ROLE_SCRIPT, ['inherit', '--session', target.session, '--from', claimedPacket.from.session], ws, env);
          if (r.json?.data) {
            coreInherit = r.json.data;
            if (Array.isArray(r.json.warnings)) warnings.push(...r.json.warnings);
          }
          if (r.exit !== 0 && r.json?.errors?.length) {
            warnings.push({ id: 'INHERIT_WARNING', message: r.json.errors.map((e) => e.message_en).join('; ') });
          }
        }
      }

      const brief = buildResumeBrief(claimedPacket, { drift, agentistics: det, coreInherit, adapterPlan });
      print(sub, { data: { ...brief, idempotent }, warnings });
      return 0;
    }
  } catch (e) {
    const pe = e instanceof PacketError ? e : e instanceof SchemaNewerError ? new PacketError(e.id, `${e.id}: ${e.text(envLang())}`, e.code, e.text('pt')) : new PacketError('ERROR', e.message, 1);
    err(`handoff: ${pe.message}`);
    const needsApproval = pe.exit === 5 ? { id: pe.id, summary: pe.message, raisesSpend: false, raisesPermissiveness: false } : null;
    print(sub, { errors: [errItem(pe.id, pe.message, pe.id === 'USAGE' ? USAGE : '', pe.messagePt, e instanceof SchemaNewerError ? e.messages() : {})], needsApproval }); // SCHEMA_NEWER: each language its own text
    return pe.exit;
  }
  return 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = cli(process.argv.slice(2));
}
