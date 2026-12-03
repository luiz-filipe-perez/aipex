// Durable handoff packet core (Spec 018 §3.9). Pure: no fs, no process.env, no child_process, no Date.now.

export const PACKET_SCHEMA = 'aipex/handoff-packet/1';
export const ID_RE = /^[A-Za-z0-9._-]{1,80}$/;
export const KINDS = Object.freeze(['manager', 'leader', 'worker', 'solo']);
export const REASONS = Object.freeze(['limit', 'context', 'account', 'harness', 'model', 'manual']);

const SECRET_RE = /(?:sk-[A-Za-z0-9]{10,}|gh[pousr]_[A-Za-z0-9]{10,}|xox[baprs]-[A-Za-z0-9-]+|AIza[A-Za-z0-9_-]{20,}|Bearer\s+\S+|(?:secret|password|api[_-]?key|token)\s*[:=]\s*\S+)/i;

export class PacketError extends Error {
  constructor(id, message, exit = 2, messagePt = message) {
    super(message);
    this.id = id;
    this.exit = exit;
    this.messagePt = messagePt;
  }
}

const arr = (v) => (Array.isArray(v) ? v.filter((x) => x != null && x !== '').map(String) : []);

/** Validates an opaque/hashed account reference; rejects emails and secret-like tokens. */
export function validateAccountRef(ref, field = 'accountRef') {
  if (ref == null || ref === '') return null;
  if (typeof ref !== 'string') throw new PacketError('INVALID_ACCOUNT_REF', `${field} must be a string`, 2);
  if (ref.includes('@')) throw new PacketError('INVALID_ACCOUNT_REF', `${field} must be opaque/hashed, never an email address`, 2);
  if (SECRET_RE.test(ref)) throw new PacketError('INVALID_ACCOUNT_REF', `${field} must not contain secret-like tokens`, 2);
  return ref;
}

/** Creates a validated `aipex/handoff-packet/1` object. */
export function createPacket(input, nowIso) {
  if (!input || typeof input !== 'object') throw new PacketError('USAGE', 'packet input must be an object', 2);
  const id = input.id;
  if (typeof id !== 'string' || !ID_RE.test(id)) {
    throw new PacketError('INVALID_ID', 'packet id must match ^[A-Za-z0-9._-]{1,80}$', 2);
  }
  const kind = input.kind || 'leader';
  if (!KINDS.includes(kind)) {
    throw new PacketError('INVALID_KIND', `kind must be one of: ${KINDS.join(', ')}`, 2);
  }
  const reason = input.reason || 'manual';
  if (!REASONS.includes(reason)) {
    throw new PacketError('INVALID_REASON', `reason must be one of: ${REASONS.join(', ')}`, 2);
  }
  const from = input.from || {};
  const limit = input.limit || {};
  let usedPct = null;
  if (limit.usedPct !== undefined && limit.usedPct !== null) {
    if (typeof limit.usedPct !== 'number' || !Number.isFinite(limit.usedPct) || limit.usedPct < 0 || limit.usedPct > 100) {
      throw new PacketError('INVALID_LIMIT_PCT', 'limit.usedPct must be a finite number between 0 and 100', 2);
    }
    usedPct = limit.usedPct;
  }
  const work = input.work || {};
  const governance = input.governance || {};
  const agentistics = input.agentistics || {};

  return {
    schema: PACKET_SCHEMA,
    id,
    kind,
    reason,
    status: 'open',
    createdAt: nowIso,
    updatedAt: nowIso,
    from: {
      session: from.session || null,
      harness: from.harness || null,
      model: from.model || null,
      accountRef: validateAccountRef(from.accountRef, 'from.accountRef'),
    },
    to: null,
    limit: {
      window: limit.window || null,
      usedPct,
      resetAt: limit.resetAt || null,
      blocked: Boolean(limit.blocked),
      returnTo: limit.returnTo || null,
      note: limit.note || null,
    },
    git: input.git && typeof input.git === 'object' ? {
      branch: input.git.branch || null,
      head: input.git.head || null,
      worktree: input.git.worktree || null,
      dirty: Boolean(input.git.dirty),
    } : null,
    work: {
      product: work.product || '',
      front: work.front || '',
      task: work.task || null,
      subtask: work.subtask || null,
      summary: work.summary || '',
      done: arr(work.done),
      inProgress: arr(work.inProgress),
      next: work.next || '',
      blockers: arr(work.blockers),
      traps: arr(work.traps),
      decisions: arr(work.decisions),
      verification: arr(work.verification),
      ...(work.queue !== undefined ? { queue: arr(work.queue) } : {}),
      ...(work.subagents !== undefined ? { subagents: arr(work.subagents) } : {}),
      ...(work.backgroundTasks !== undefined ? { backgroundTasks: arr(work.backgroundTasks) } : {}),
    },
    governance: {
      autonomous: Boolean(governance.autonomous),
      until: governance.until || null,
      authorizations: arr(governance.authorizations),
      deferred: arr(governance.deferred),
    },
    subordinates: Array.isArray(input.subordinates) ? input.subordinates : [],
    agentistics: {
      group: agentistics.group || null,
      leads: arr(agentistics.leads),
      switchMode: agentistics.switchMode || null,
    },
  };
}

/**
 * Claims a packet atomically for `target`. Idempotent for the same `target.session`;
 * throws PacketError('ALREADY_CLAIMED', ..., 5) if claimed by a different session.
 */
export function claimPacket(packet, target, nowIso) {
  if (!target || typeof target.session !== 'string' || !target.session) {
    throw new PacketError('USAGE', '--session is required to claim a packet', 2);
  }
  const accountRef = validateAccountRef(target.accountRef, 'to.accountRef');
  if (!packet.to) {
    return {
      idempotent: false,
      packet: {
        ...packet,
        status: packet.status === 'resumed' ? 'resumed' : 'claimed',
        updatedAt: nowIso,
        to: {
          session: target.session,
          harness: target.harness || null,
          model: target.model || null,
          accountRef,
          claimedAt: nowIso,
        },
      },
    };
  }
  if (packet.to.session === target.session) {
    return { idempotent: true, packet };
  }
  throw new PacketError(
    'ALREADY_CLAIMED',
    `packet "${packet.id}" is already claimed by session "${packet.to.session}"`,
    5,
  );
}

/**
 * Inspects packets for an active claim or open packet in the given scope (single-election check).
 */
export function checkElection(packets, { product, front, role, id, nowMs = 0 } = {}) {
  const matches = packets.filter((p) => {
    if (!p || p.schema !== PACKET_SCHEMA) return false;
    if (id) return p.id === id;
    if (product && (p.work?.product || '') !== product) return false;
    if (front && (p.work?.front || '') !== front) return false;
    if (role && p.kind !== role) return false;
    return true;
  });
  const openPackets = matches.filter((p) => p.status === 'open').map((p) => p.id);
  const claimed = matches.find((p) => p.status === 'claimed' || p.status === 'resumed');
  const activeClaim = claimed
    ? { id: claimed.id, session: claimed.to?.session || null, harness: claimed.to?.harness || null, claimedAt: claimed.to?.claimedAt || null }
    : null;
  const claimable = !activeClaim && openPackets.length > 0;
  const refPacket = claimed || matches.find((p) => p.status === 'open') || matches[0] || null;
  const resetAt = refPacket?.limit?.resetAt || null;
  const resetMs = resetAt ? Date.parse(resetAt) : NaN;
  const resetReady = Number.isFinite(resetMs) ? resetMs <= nowMs : null;
  return {
    claimable,
    activeClaim,
    activeHolder: claimed?.to?.session || null,
    claimedBy: claimed?.to?.session || null,
    resetReady,
    openPackets,
    matchedCount: matches.length,
  };
}

/** Compares saved git state against current git state and returns drift warnings. */
export function detectGitDrift(savedGit, currentGit) {
  if (!savedGit || !currentGit) return [];
  const warnings = [];
  if (savedGit.branch && currentGit.branch && savedGit.branch !== currentGit.branch) {
    warnings.push({ id: 'GIT_BRANCH_CHANGED', message: `git branch changed from ${savedGit.branch} to ${currentGit.branch}` });
  }
  if (savedGit.head && currentGit.head && savedGit.head !== currentGit.head) {
    warnings.push({ id: 'GIT_HEAD_MOVED', message: `git HEAD moved from ${savedGit.head} to ${currentGit.head}` });
  }
  if (currentGit.dirty) {
    warnings.push({ id: 'GIT_DIRTY', message: 'working tree has uncommitted changes' });
  }
  return warnings;
}

/** Renders a durable handoff packet to <= 80 lines of markdown matching `method/leadership-handoff.md`. */
export function renderMarkdown(packet) {
  const w = packet.work || {};
  const g = packet.governance || {};
  const l = packet.limit || {};
  const fromStr = [packet.from?.session, packet.from?.harness, packet.from?.model].filter(Boolean).join(' / ') || 'none';
  const lines = [
    `# Handoff · ${w.product || 'workspace'} / ${w.front || packet.id}`,
    '',
    `Packet: ${packet.id} · Kind: ${packet.kind} · Reason: ${packet.reason} · Status: ${packet.status}`,
    `From: ${fromStr} · Task: ${w.task || 'none'} · Subtask: ${w.subtask || 'none'}`,
    `Limit: ${l.window || 'none'} ${l.usedPct != null ? `${l.usedPct}%` : ''} · Reset: ${l.resetAt || 'none'} · Updated: ${packet.updatedAt}`,
    '',
    '## 1. State',
    w.summary ? `- Summary: ${w.summary}` : '- Summary: none',
    `- Done: ${w.done?.length ? w.done.slice(0, 4).join('; ') : 'none'}`,
    `- In progress: ${w.inProgress?.length ? w.inProgress.slice(0, 3).join('; ') : 'none'}`,
    `- Blockers: ${w.blockers?.length ? w.blockers.slice(0, 3).join('; ') : 'none'}`,
    '',
    '## 2. Next step',
    w.next || 'none',
    '',
    '## 3. What bites first',
    ...(w.traps?.length ? w.traps.slice(0, 5).map((t) => `- ${t}`) : ['- none']),
    '',
    '## 4. Live subordinates',
    '| Session | Role |',
    '|---|---|',
    ...(packet.subordinates?.length
      ? packet.subordinates.slice(0, 10).map((s) => `| ${s.id || s} | ${s.role || 'worker'} |`)
      : ['| none | - |']),
    '',
    '## 5. Governance & Autonomous',
    `- Autonomous: ${g.autonomous ? 'ON' : 'OFF'}${g.until ? ` (until ${g.until})` : ''}`,
    `- Authorizations: ${g.authorizations?.length ? g.authorizations.slice(0, 4).join('; ') : 'none'}`,
    `- Deferred: ${g.deferred?.length ? g.deferred.slice(0, 4).join('; ') : 'none'}`,
    '',
    '## 6. Decisions in force',
    ...(w.decisions?.length ? w.decisions.slice(0, 5).map((d) => `- ${d}`) : ['- none']),
    '',
    '## 7. Subagents & background tasks',
    `- Subagents: ${w.subagents?.length ? w.subagents.slice(0, 5).join('; ') : 'none live'}`,
    `- Background tasks / Monitors: ${w.backgroundTasks?.length ? w.backgroundTasks.slice(0, 5).join('; ') : Array.isArray(w.backgroundTasks) ? 'none live' : 'unknown (not declared; the old leader stops its Monitors and background tasks first)'}`,
  ];
  return lines.slice(0, 80).join('\n') + '\n';
}

/** Builds a compact, zero-rework structured resume brief. */
export function buildResumeBrief(packet, { drift = [], agentistics = null, coreInherit = null, adapterPlan = null } = {}) {
  const isAgentistics = Boolean(agentistics?.active);
  return {
    id: packet.id,
    kind: packet.kind,
    reason: packet.reason,
    status: packet.status,
    from: packet.from,
    to: packet.to,
    limit: packet.limit,
    work: packet.work,
    governance: packet.governance,
    subordinates: packet.subordinates,
    gitDrift: drift,
    coreInherit,
    agentistics: {
      active: isAgentistics,
      group: packet.agentistics?.group || null,
      leads: packet.agentistics?.leads || [],
      switchMode: packet.agentistics?.switchMode || null,
      recommendSwitchAccount: Boolean(isAgentistics && packet.reason === 'limit'),
      adapterPlan,
    },
  };
}
