# 033: declare the role at session open, then verify it

Status: implemented as core + CLI + skill wiring (2026-12-01); QA by another model pending. Origin: a manager opened a "leader" session whose role was only written in the opening prompt; it started as a worker (no `[ LÍDER ]` prefix, worker briefing). Related: [018](018-leadership-handoff.md) §3.5 (`session.setRole`), [019](019-agentistics-adapter.md) §3.3, [004](004-role-registry.md).

## 1. Problem

Role is an attribute of the session (Agentistics: `agentistics_session_role`), not of the prompt. Today 018/019 set the role during a handoff, but (a) nothing reads it back (`changed: true` becomes `ok` and the engine moves on), and (b) a plain open of a leader, manager or worker has no rule at all, so the prompt ends up as the only source.

## 2. Rules

- **R1 Declare.** Opening or handing over a session with a role MUST call the role setter (`agentistics_session_role(ref=NEW, role=...)`; `manager` maps to `leader`, 019 §3.3) as its own step, never only as text in the prompt.
- **R2 Verify.** After declaring, read the role back (`agentistics_session_role(ref=NEW)` with no `role`) and compare with the request. A mismatch is a hard failure: code `ROLE_MISMATCH`, exit 3, nothing else proceeds, and the opener reports it. Retrying the setter once is allowed; a second mismatch stops.
- **R3 Prompt is never the source.** The opening prompt may say the role for the model's benefit; no step may treat it as proof. The check compares the read-back only. If the read-back is missing or unparsable the result is `ROLE_UNVERIFIED` (exit 3), never a pass.
- **R4 Title.** For `leader` the read-back title MUST carry the leader prefix (`[ LEADER ] -` or `[ LÍDER ] -`); for `worker` it MUST NOT. A wrong prefix is `ROLE_MISMATCH`.
- **R5 Degradation.** With Agentistics absent or `agentistics.mode: "off"` the check does not run and nothing fails (019 principle 1).

## 3. Command

`aipex role assert --want leader|manager|worker [--json] < readback.json` reads the JSON that `agentistics_session_role` returned (scripts never speak MCP, 019 principle 2). Exit 0 verified; 3 `ROLE_MISMATCH` or `ROLE_UNVERIFIED`; 2 usage. The `agentistics` skill runs this check after the setter, both on a plain open and in the handoff loop.

The session-start line `ROLE_MISMATCH` of `role.mjs context` (019) is a different, passive check: it only warns and changes nothing, and it accepts looser prefixes (`[LEADER]`, `[ LIDER ]`, any position) than the strict `^[ LEADER|LÍDER ] - ` of R4. Only the active exit-3 failure of `role assert` is a report trigger (034 R1); the passive warning is not. `role assert` is the active check of the opener.

Engine wiring (`scripts/lib/handoff-core.mjs` `ack`, `scripts/agentistics.mjs`): `--ack role --result ok|failed --code ok|already` takes `--readback '<json>'`, the answer of `agentistics_session_role(ref=NEW)`. The step becomes `done`/`tolerated` only if `assertRole(step.args.role, readback)` passes; otherwise it is `failed` with code `ROLE_MISMATCH` or `ROLE_UNVERIFIED` (no or unparsable `--readback`), the warning of the same id is printed and the command exits 3. `--retry role` works once; the second failure is `HANDOFF_STUCK` (exit 5, 018 §3.7). Scripts still never speak MCP: the opener passes the read-back. The open recipe of the `agentistics` skill (non-handoff opens) keeps using `aipex role assert`. The command is routed by `install.mjs` (`aipex role assert`); a test calls it by that path.

## 4. Tests

Engine (`tests/handoff.test.mjs`, FakeAgentistics): `role` ack without or with a bad read-back fails, retry once, second failure is HANDOFF_STUCK; a verified read-back (also with `already`) resolves it. Pure core (`aipex/scripts/lib/role-assert-core.mjs`) plus CLI: leader ok (prefix pt and en); leader requested but worker read back; worker with leader prefix; manager accepts native `leader`; empty or garbage read-back is `ROLE_UNVERIFIED`; the prompt text never changes the result; usage error exits 2.

## 5. Not covered

Changing another session's role (Agentistics allows it only for sessions you started) and Nay's hard ban on role changes (019 §3.5) are unchanged.
