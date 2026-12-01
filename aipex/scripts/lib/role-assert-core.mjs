// Spec 033: compare a role the opener asked for with the role read back from the session.
const NATIVE = { leader: 'leader', manager: 'leader', worker: 'worker' };
const LEADER_TITLE = /^\[ (LEADER|LÍDER) \] - /;

/** @returns {{ok:boolean, code:string|null, want:string, got:string|null}} */
export function assertRole(want, readback) {
  const native = NATIVE[want];
  if (!native) throw new RangeError(`unknown role: ${want}`);
  const got = readback && typeof readback.role === 'string' ? readback.role : null;
  if (!got) return { ok: false, code: 'ROLE_UNVERIFIED', want, got };
  const title = typeof readback.title === 'string' ? readback.title : '';
  const prefixed = LEADER_TITLE.test(title);
  const ok = got === native && prefixed === (native === 'leader');
  return { ok, code: ok ? null : 'ROLE_MISMATCH', want, got };
}
