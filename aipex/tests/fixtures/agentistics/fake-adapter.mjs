// Fake Agentistics for tests/handoff.test.mjs: the five operations of Spec 018 §3.5 with scripted results.
// It answers in the raw shapes that scripts/lib/agentistics-core.mjs normalizes, and logs every call.

export class FakeAgentistics {
  /**
   * `live`: live session ids. `roles`: { id: 'leader' }. `links`: { sessionId: taskId } (task-level filing).
   * `groups`: [{ id, sessions: [] }]. `parents`: { child: parent }. `adopt`: false when no native reparent exists.
   * `script`: { op or "retire": [error|null, ...] } forced answers, consumed in order (null = tool missing).
   */
  constructor({ live = [], roles = {}, links = {}, groups = [], parents = {}, adopt = true, script = {} } = {}) {
    Object.assign(this, { live: new Set(live), roles: { ...roles }, links: { ...links }, groups, parents: { ...parents }, adoptOk: adopt, script });
    this.calls = [];
  }

  call(op, args) {
    const queue = this.script[args.retirePredecessor ? 'retire' : op];
    let raw;
    if (queue && queue.length) {
      const code = queue.shift();
      raw = code === null ? null : { error: code };
    } else raw = this[op](args);
    const changed = !!raw && !raw.error && raw.already !== true && raw.changed !== false && raw.group !== null;
    this.calls.push({ op, args, raw, changed });
    return raw;
  }

  'session.setRole'({ session, retirePredecessor: old }) {
    if (old) {
      if (!this.live.has(old)) return { error: 'not_found' };
      if (!this.links[session]) return { error: { code: 'no_task', status: 422 } };
      if (this.roles[old] !== 'leader') return { already: true };
      delete this.roles[old];
      // Agentistics ends OLD after its current turn (up to 10 minutes later), so it is still live here
      return { ok: true, retire: 'held' };
    }
    if (this.roles[session] === 'leader') return { changed: false };
    this.roles[session] = 'leader';
    return { changed: true };
  }

  'task.linkSession'({ task, session }) {
    const t = typeof task === 'string' ? task : this.links[task.ledBy];
    if (!t) return { error: { code: 'no_such_task', status: 422 } };
    if (this.roles[session] !== 'leader') return { error: { code: 'leader_only', status: 422 } };
    if (this.links[session] === t) return { already: true };
    this.links[session] = t;
    return { ok: true, movedFrom: null };
  }

  'group.join'({ session, like }) {
    const g = this.groups.find((x) => x.sessions.includes(like));
    if (!g) return { group: null };
    if (g.sessions.includes(session)) return { already: true };
    g.sessions.push(session);
    return { ok: true };
  }

  'session.adopt'({ child, parent }) {
    if (!this.adoptOk) return { error: 'unsupported' };
    if (!this.live.has(child)) return { error: 'not_live' };
    if (this.parents[child] === parent) return { already: true };
    this.parents[child] = parent;
    return { ok: true };
  }

  /** session.listChildren(OLD): live sessions whose native parent is OLD (F7). */
  listChildren(old) {
    return Object.entries(this.parents).filter(([c, p]) => p === old && this.live.has(c)).map(([id]) => ({ id, live: true }));
  }

  /** Probe answer for a stub `agentop session ls --json`. */
  sessions() {
    return [...this.live].map((id) => ({ id, status: 'running', label: this.roles[id] === 'leader' ? `[ LEADER ] ${id}` : id }));
  }

  get stateChanging() { return this.calls.filter((c) => c.changed); }
  ops() { return this.calls.map((c) => (c.args.retirePredecessor ? 'retire' : c.op)); }
}
