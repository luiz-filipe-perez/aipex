# Spec 042: AIPEx without Agentistics

Status: implemented. Goal (owner): AIPEx works WITH and WITHOUT Agentistics. Agentistics is an optional adapter ([018](018-leadership-handoff.md), [019](019-agentistics-adapter.md), [034](034-problem-reports.md)), never a requirement.

## 1. Degradation contract

"Without Agentistics" means: no `AGENTOP_*` variable, no `agentop` on `PATH`, and no `agentistics_*` tools in the model session.

- **D1** No command starts, waits for or asks for anything Agentistics-only. The one allowed probe is `agentop session ls --json` (read-only, 5 s cap, [019](019-agentistics-adapter.md) §3.1); a missing, failing or slow binary equals "absent".
- **D2** Absence is silent for every command that has a plain-file path (status, doctor, config, role, handoff, report, adjust, route, spend, limits, package). Where Agentistics is the only way to do the step (the `agentistics handoff` step engine), the command exits 0 with the warning `AGENTISTICS_ABSENT` and applies the core behaviour.
- **D3** Exit codes are stable and independent of Agentistics: 0 ok, 2 usage, 3 missing input or workspace, 4 not found, 5 `NO_TERMINAL` (init and account add need a person), 13 `NO_CANDIDATE`. Agentistics being absent never introduces a new code.
- **D4** `report draft` prints no owner notice without `AGENTOP_MANAGED_ID` (`notice: null`, [034](034-problem-reports.md) R4).
- **D5** Limits without Agentistics: the CLI source (`limits set`) and the usage readers stay; an account with no source reports `SOURCE_ABSENT`, band `unknown`, exit 0 ([016](017-usage-limits.md)). `limits ingest --origin agentistics` is only for a feed someone pipes in.
- **D6** Approval gates are unchanged: nothing here lowers or bypasses them.

## 2. Criteria

- **S0** The test child has no `AGENTOP_*` and no `agentop`.
- **S1** install, status, doctor, config show, package --check, limits, spend exit 0 and never mention agentop/agentistics tools.
- **S2** init without a terminal: exit 5, `NO_TERMINAL`.
- **S3** role assert, role set/get/context/roster work; roster says `liveness unknown`.
- **S4** handoff save/check/claim/resume work on the file packet; `agentistics handoff` warns `AGENTISTICS_ABSENT`.
- **S5** report draft (`notice: null`), adjust, route, hints work.
- **S6** limits with a declared account and no source: `SOURCE_ABSENT`, `origin: none`, exit 0.
- **S7** an `agentop` that exits non-zero never blocks status, roster or agentistics handoff.

Tests: `aipex/tests/standalone.test.mjs`. Results table: [docs/STANDALONE.md](../docs/STANDALONE.md).

## 3. Findings

Verification found no degradation defect, so no code changed. A workspace without `.aipe/` makes handoff, report, adjust and spend answer `NO_WORKSPACE` (exit 3); that is AIPe, not Agentistics, and the message already says what is missing.

## 4. Mode parity

Read-only commands MUST behave identically with and without Agentistics ([019](019-agentistics-adapter.md) §3.1 S1/S2), differing only in fields that by definition report mode or live-session presence.

**Matrix commands (`--json`):** `status`, `doctor`, `limits --no-probe`, `spend --week`, `catalog show`, `report list`, `config show --effective`, `config get agentistics.mode`, `route --kind docs --dry-run`, `adjust list`, `handoff check`.

**Comparison:** Run each command in an identical workspace (with `.aipe/`, git, and a declared account) without Agentistics (no `AGENTOP_MANAGED_ID`, no `agentop` on `PATH`) and with Agentistics (`AGENTOP_MANAGED_ID` set and a stub `agentop` answering `session ls --json`). Both runs compare:
- **Exit code:** exact match.
- **`--json` envelope:** exact deep equality after stripping mode-defined fields:
  - `status`: `data.agentistics` (mode, signals, live session count), `data.role` (when neither `--session` nor `AIPEX_SESSION_ID` is passed, because `AGENTOP_MANAGED_ID` is the last fallback per [019](019-agentistics-adapter.md) §3.1), `data.router.liveFronts` (`basis` `"probe"` vs `"registry"`, and `count` derived from probe vs registry), and `data.router.caps.parallel.{used,hit}` (derived from `liveFronts.count`).
  - `route`: `data.id` (per-run random suffix).

Write commands are outside the read-only matrix; notably, `report new` emits an owner `notice` only when `AGENTOP_MANAGED_ID` is set ([019](019-agentistics-adapter.md), [034](034-problem-reports.md) R4), which is an intentional mode difference.

**Status mode line:** Human `status` output states the mode on its existing `Agentistics:` line (`Mode: standalone` or `Mode: agentistics`), reusing that line rather than adding a second one.

**Criteria:**
- **P1** Every matrix command returns the same exit code in standalone and agentistics modes.
- **P2** Every matrix command returns the same `--json` envelope in both modes modulo the mode-defined fields above.
- **P3** Human `status` output contains `Mode: standalone` when inactive and `Mode: agentistics` when active on the `Agentistics:` line. *Amendment 2026-12-09:* this literal is the English output; in pt only the word `Mode` is translated (`modo: standalone` / `modo: agentistics`, lowercase, inside the same parentheses); `standalone` is the one name of the mode in every language (owner, 2026-12-09).
- **P4** Automated in `aipex/tests/mode-parity.test.mjs` using `fakeAgentop` + `AGENTOP_MANAGED_ID` vs isolated env.
