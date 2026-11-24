# Phase 2 · Slice 3 plan: Agentistics adapter and handoff step engine

Rows (all tagged slice 3 in `specs/PHASE2-CODE-CHANGES.md` §1): adapter command `aipex agentistics handoff`
(step engine, behind the detector, no `--transport`); `buildContext` incomplete-handoff line; `tests/handoff.test.mjs`
with a fake adapter; `skills/agentistics/SKILL.md` + leadership skill keeps only the method; `sessionId()` fallback to
`AGENTOP_MANAGED_ID`; `liveIds()` fallback to `agentop session ls --json`; `ROLE_MISMATCH`; `method/agentistics-adapter.md`;
`tests/agentistics-adapter.test.mjs`. Owner specs: 018 §3.5-3.8, §6; 019 §3.1-3.6, §6. Decisions D10, D12, D13.

## Shape

- `scripts/lib/agentistics-core.mjs` (pure, no MCP, no network): `detect`, `probeAgentop` (the one read-only probe,
  `execFileSync`, no shell, 5 s), `normalizeResult`, `ackFor`, `mapPlanLimits`, `buildNayRoster`, `hintDecision`,
  `hintText`. Roster writer and hint wiring are slice 10; their pure builders and gates are tested here (019 §6).
- `scripts/lib/handoff-core.mjs` (pure): plan from successor record + subordinates, `--ack`/`--retry` transitions,
  `next`, `complete`, `closeAllowed`, warnings. Shared by the engine and `role.mjs context`.
- `scripts/agentistics.mjs`: `aipex agentistics handoff`, dispatched from `install.mjs run`. Runs core `inherit`
  (`role.mjs`, child process, idempotent), then the plan; writes only `inherited.{transport,steps}` of the successor.
- `role.mjs`: `sessionId()` and `liveIds()` fallbacks, `ROLE_MISMATCH`, incomplete-handoff line. Adapter mode comes
  from the effective object (016); a config that fails to load counts as `off` (no adapter binary started).

## Steps (test first for each, commit per green step)

0. **Test isolation.** `tests/fixtures/agentistics/env.mjs`: env without `AGENTOP_MANAGED_ID` and a `PATH` with no
   real `agentop`; existing suites that spawn `role.mjs` use it (bodies unchanged, A14). Fake `agentop` stub writer.
1. **Adapter core.** Detection (`auto`/`on`/`off` × S1/S2/S3), result normalizer (all codes of 018 §3.5), plan-limits
   mapper (discards plan labels and `recommendation`; `hold` → `blocked`; `stale` backdated), Nay roster builder,
   hint gate (TTY/JSON/quiet/off/detected, 7-day cadence, rotation, `periodDays` < 7 never shortens).
2. **role.mjs fallbacks.** `AGENTOP_MANAGED_ID` after `sessionIdEnv`; `agentop session ls --json` only when no
   `liveSessionsCommand` and mode not `off`, argv exactly `session ls --json` (A12 trap binary); `ROLE_MISMATCH`.
3. **Handoff engine.** S1-S14 of 018 §6 with the fake adapter in `tests/fixtures/agentistics/fake-adapter.mjs` and a
   driver loop; order guard (`UNKNOWN_STEP`, `OUT_OF_ORDER`), F1/F2 resets, two-try `HANDOFF_STUCK`, `ADAPTER_PENDING`
   fallback close rule, late Agentistics (A11), byte-identical rerun (A5), `AGENTISTICS_ABSENT`.
4. **Context line.** `Handoff from <old> is incomplete: <n> steps open, next "<step>".` only from adapter steps;
   worst case within 1,200 (en/pt).
5. **Docs.** `method/agentistics-adapter.md`, `skills/agentistics/SKILL.md` (≤300-char description, ≤120 lines),
   README en/pt, AGENTS.md, llms.txt, method README row.

## Out of scope

Nay roster writing on `set`/`inherit` and `.aipex/nay/README.md` (slice 10); hint printing in `aipex status|limits|doctor`
and `aipex hints off` (slice 10; those commands do not exist yet); `aipex limits ingest` (slice 4, uses `mapPlanLimits`);
MCP mirroring after `set` (skill text only); `ROLE_MISMATCH` in `doctor`.
