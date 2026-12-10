# Spec 022: Verification matrix and release criteria

Status: partial (re-recorded 2026-12-02 in [RELEASE-0.2.0-GATES](RELEASE-0.2.0-GATES.md): G1 1024 tests passing on Node 24 and 18, G2 and G5a to G5e pass in `release-check`, fork history scanned clean; G3 Windows, G5f version text, the company-name list and G6 are the owner's; G4 not re-run here; `v0.2.0` not tagged); audited 2026-12-02, see [STATUS-AUDIT](STATUS-AUDIT.md). Scope: single verification matrix across commands, harnesses, environments, and failure modes, plus Phase 2 slice gates and release criteria. Each row links to its owner specification; this spec defines the release bar, not individual feature contracts.

## Index

1. [Problem](#1-problem)
2. [Principles](#2-principles)
3. [Contract](#3-contract)
4. [Limits](#4-limits)
5. [Acceptance criteria](#5-acceptance-criteria)
6. [Test plan](#6-test-plan)
7. [Open questions](#7-open-questions)
8. [Changes required elsewhere](#8-changes-required-elsewhere)

## 1. Problem

AIPEx verification requirements are currently scattered across `specs/007-plugin-and-hooks.md`, `specs/008-installer.md`, `specs/014-token-budget.md`, and Phase 1 QA findings (`I9`, `M4`, `M14`). Running `npm test` (`package.json:15`, `node --test`) alone does not prove Node 18 compatibility, Windows path/EOL behavior, operation without Agentistics, Phase 1-to-Phase 2 state migration, `doctor`, `--uninstall`, idempotent re-runs, or marketplace release readiness.

## 2. Principles

1. **Disposability first:** every E2E and QA check runs in a throwaway `HOME`, `AIPEX_HOME`, and workspace; never mutate the real user environment or global git config (`aipex/install.mjs:130-140`).
2. **One owner per row:** every verification row points to the spec that owns its contract; Spec 022 aggregates gates without duplicating feature rules.
3. **No silent skips:** unexecuted environments (such as Node 18, Windows, or `claude plugin validate`) are recorded as `pending` or `blocked`, never reported as passing.
4. **Release decisions upfront:** packaging items like `config.json` retention on `--uninstall` (`M4`) are explicit release gates, not QA surprises. The plugin icon (`M14`) is decided too: finishing work, not a gate (owner decision 2026-11-24).
5. **Independent QA:** a release candidate requires verification by a different model/harness than the author, plus zero-leakage scans across tree and git history.

## 3. Contract

### 3.1 Cross-cutting verification matrix (commands, environments, failure modes)

| Check / Dimension | Command / Trigger | Expected Behaviour & Pass Condition | Failure Mode Covered | Owner Spec |
|---|---|---|---|---|
| **Node 18 & current Node** | `node --test` on Node `>=18.0.0` (18.x LTS) and current active Node | All unit, budget, and contract tests exit 0 with zero external runtime dependencies (`package.json:9,15`) | ESM/dynamic-import or API incompatibility on Node 18 | [021](021-phase1-compat-budget.md) |
| **Windows (`win32`)** | `aipex/install.mjs`, `role.mjs`, `pair-guard.mjs`, `resolve-specialist.mjs` on `win32` | `shell: true` for CLI lookup (`aipex/install.mjs:202`), `path.resolve`/drive-letter handling, LF preserved by `.gitattributes:1-4`, `AIPEX_HOME` / `USERPROFILE` resolved | Backslash path mismatch, CRLF breaking shell hooks, missing `.cmd` shim | [009](009-workspace-and-i18n.md), [020](020-harness-contract.md), [021](021-phase1-compat-budget.md) |
| **Without Agentistics** | `role.mjs`, `limits`, `route`, `aipex/install.mjs` with no Agentistics MCP / binary | Local role registry and the minimal `inherit` succeed (`aipex/scripts/role.mjs:173-187`); handoff runs by the document and the method, with no step engine, and `aipex agentistics handoff` only warns `AGENTISTICS_ABSENT` (owner decision 2026-11-24); limits fall back to `cli`, `ledger`, `manual`, or `none` with explicit freshness/uncertainty; exit 0 | Crash, hang, or hidden dependency when Agentistics is absent | [017](017-usage-limits.md), [018](018-leadership-handoff.md), [019](019-agentistics-adapter.md) |
| **Usage limits per harness** | `aipex limits --json` over each fixture of Spec 017 §6, per Tier 1 harness, with and without Agentistics | Same record shape from every origin; absent sources give `origin: none` and band `unknown`; billing never derived | Stale or missing meter read as healthy; billing presumed | [017](017-usage-limits.md), [019](019-agentistics-adapter.md), [020](020-harness-contract.md) |
| **Phase 1 → Phase 2 migration** | `aipex migrate` (or install upgrade) on fixture with Phase 1 `.aipe/` + `.aipex/config.json` + legacy state | Copies legacy AIPEx state into `.aipex/` and `~/.aipex/` (never moves it); never writes inside `.aipe/`; idempotent on re-run; rollback restores prior state on failure | Split state across a legacy folder inside AIPe's `.aipe/` and `.aipex/`, partial write, or data loss | [015](015-state-paths-migration.md) |
| **Second run (idempotency)** | Run `aipex/install.mjs` / `init`, `migrate`, `doctor`, and `role` twice | Second run produces byte-identical managed files (`AGENTS.md`, `GEMINI.md`, `pre-commit`, `.gitignore`, `.aipex/`), zero duplicate blocks, exit 0 | Duplicate `<!-- aipex:begin -->` or `# aipex:begin` blocks, duplicate config/adjustments | [008](008-installer.md), [015](015-state-paths-migration.md), [020](020-harness-contract.md) |
| **`doctor` & `doctor --budget`** | `aipex doctor [--budget] [--json]` | Verifies runtime, workspace markers, git hook, harness blocks, migration state, and exact char/token counts (`ceil(chars / 4)`); local-only, no telemetry | Stale runtime path, broken hook, silent budget drift | [014](014-token-budget.md), [015](015-state-paths-migration.md), [021](021-phase1-compat-budget.md) |
| **`uninstall`** | `aipex/install.mjs --uninstall` | Strips only owned blocks (`aipex/install.mjs:104-111,164-171`) and `aipex-*` files; deletes files only when empty; preserves user text; follows Spec 021 rule for `.aipex/config.json` (`M4`) | User content deleted, foreign hook altered, or ambiguous `.aipex/config.json` state | [008](008-installer.md), [021](021-phase1-compat-budget.md) |
| **Token budget (Spec 014)** | `npm test` (`aipex/tests/budget.test.mjs`) | Enforces caps: `SessionStart` `additionalContext` ≤1,200 chars (`aipex/scripts/role.mjs:238` currently caps at 10,000), `description` ≤300 chars, skill body ≤120 lines, managed block ≤40 lines, adjustments ≤160/1,000 chars | Silent context bloat or unannounced truncation | [013](013-project-adjustments.md), [014](014-token-budget.md), [021](021-phase1-compat-budget.md) |
| **External hook & path safety** | `aipex/install.mjs` with global `core.hooksPath` and `pair-guard.mjs` | Refuses global/outside `core.hooksPath` (`aipex/install.mjs:130-140`); prints manual line; `AIPEX_PAIR_ANY=0` stays blocked; non-`.aipe/` `SessionStart` returns `{}` | Overwriting user's global git hooks or leaking workspace context | [006](006-pair-guard.md), [007](007-plugin-and-hooks.md), [008](008-installer.md) |

### 3.2 Per-harness verification matrix

All Tier 1 harnesses (`claude`, `codex`, `gemini`, `antigravity`, `cursor`, `copilot`, `opencode`) MUST pass the shared contract suite defined in [Spec 020](020-harness-contract.md):

| Capability / Mode | Verification Proof | Failure Mode Covered | Owner Spec |
|---|---|---|---|
| **Instructions & skills** | Install writes only marked blocks (`≤40` lines) or `.agents/skills/` / `.claude/skills/` (`description ≤300` chars); zero clone paths | Clone path embedded in generated files; overwriting user `AGENTS.md` / `GEMINI.md` | [014](014-token-budget.md), [020](020-harness-contract.md) |
| **Hooks & `SessionStart`** | With native hook: valid JSON ≤1,200 chars in workspace, `{}` outside; worst case (every one-line notice of [018](018-leadership-handoff.md) and [019](019-agentistics-adapter.md) at once, plus adjustments; and a Cortex session of [023](023-cortex.md) with adjustments) still ≤1,200 or the explicit over-budget result of Spec 014 §4.2; without native hook: digest in managed block | Hanging on stdin without `--stdin` (`aipex/scripts/role.mjs:233`); invalid JSON crashing harness | [007](007-plugin-and-hooks.md), [020](020-harness-contract.md) |
| **Untrusted hooks** | Adapter prints exact manual trust command without modifying harness trust/security config | Silent failure or unauthorized edit of user trust settings | [020](020-harness-contract.md) |
| **Subagent / role degradation** | Harnesses without subagents emit role instructions pointing to `role.mjs get --session <id>`; without a `model` field the harness is not routable (exit 13, Spec 020 §3.2), without `effort` the prompt states the tier | Adapter throws or drops role/effort guidance | [020](020-harness-contract.md) |
| **Pair guard (`PreToolUse` / git)** | `PreToolUse` or git `pre-commit` blocks partial paired-file commit (`CLAUDE.md`/`AGENTS.md`); allows single-file repo when pair absent | Blocking commits in repos that only have one file of a pair | [006](006-pair-guard.md), [020](020-harness-contract.md) |

### 3.3 Phase 2 slice verification gates

Each Phase 2 delivery slice MUST pass its gate before the next slice begins:

| Slice | Deliverable | Minimum Verification Gate | Owner Spec |
|---:|---|---|---|
| **0** | Path freeze (`.aipe/` read-only vs `.aipex/`), file owners, migration, `aipex/tests/budget.test.mjs` | Legacy fixture migrates idempotently + rollback; `npm test` enforces Spec 014 caps; grep confirms zero legacy state paths | [015](015-state-paths-migration.md), [021](021-phase1-compat-budget.md) |
| **1** | Effective config loader & typed router input | `route` accepts typed effective object without reading files; layers, origin, journal, and approval tested | [012](012-config-management.md), [016](016-effective-config.md) |
| **2** | Minimal core `role.mjs inherit`, `aipex/method/leadership-handoff.md`, worker list | JSON output has `local[]` and `subordinates[]` and no steps; re-points `superior`, sets `replaced_by`, copies `task` and `handoffDoc`; `--status`/`--ack` refused with `ADAPTER_ONLY`; no adapter call (owner decision 2026-11-24) | [018](018-leadership-handoff.md) |
| **3** | Optional Agentistics adapter (role, task, subtask, group, handback) and its handoff step engine `aipex agentistics handoff` (moved from slice 2, owner decision 2026-11-24) | Integration fixture tests C8 order (`leader` → `task_session` → group → workers → notices → `retirePredecessor`), mid-flight adapter failure, a native handoff answered with `already`, and `AGENTISTICS_ABSENT` without the adapter | [018](018-leadership-handoff.md), [019](019-agentistics-adapter.md) |
| **4** | Normalized usage limits (`agentistics`, `cli`, `ledger`, `manual`, `none`) + dated price catalog | Fixtures for all 5 sources + stale/unavailable + dated price transition emit identical schema | [017](017-usage-limits.md) |
| **5–7** | Static router, account/billing onboarding, live quota brakes & mixing | Account billing never assumed; quota brake blocks new fronts; deterministic route tests without live network | [010](010-router.md): slice 5 F1, 6 F1b, 7 F2; [016](016-effective-config.md), [017](017-usage-limits.md) |
| **8–9** | Escalation ladder, cross-model QA, `doctor`, refresh, harness adapters | `aipex/tests/harness-contract.test.mjs` green for all Tier 1 harnesses; `doctor --budget` matches `aipex/tests/budget.test.mjs` | [010](010-router.md) §6: slice 8 F3; [020](020-harness-contract.md), [022](022-verification-release.md) |
| **10** | Occasional Agentistics hint (on by default; owner decision 2026-11-24) & Nay (present only with Agentistics; owner decision 2026-11-24) | Verified only after non-Agentistics path is stable; hint never in injected context, at most once per 7 days, never the same text twice in a row, off with `aipex hints off` | [014](014-token-budget.md), [019](019-agentistics-adapter.md) |
| **11** | Cortex: `aipex cortex` (`open`, `approve`, `close`, `status`, `hire`), brief and report shape, caps and approval modes, ledger lines, nudge, both transports; gate after slices 5, 7 and 8 | `aipex/tests/cortex.test.mjs` green with invented harnesses, models and repos (023 §6); a Cortex never writes outside `cortex/<id>/`; its spend reaches the brakes through the `ledger` origin; no Cortex line in SessionStart outside a Cortex session | [023](023-cortex.md), [010](010-router.md), [017](017-usage-limits.md) |
| **13** | Status: `aipex status` (`--session`, `--no-probe`, `--strict`, `--quiet`, `--json`, `--lang`) | `aipex/tests/status.test.mjs` (ST1–ST18) green; read-only (only `hints.json` on TTY); `--strict` exits 4 on doctor warnings/errors; no `cli` probe | [024](024-status.md), [012](012-config-management.md), [019](019-agentistics-adapter.md) |

### 3.4 Release criteria

A release tag (`0.x.y`) MUST NOT be published until all of the following are recorded as passing, unless a gate is explicitly marked `deferred` (which requires declaring in `README.md` and `README.pt-BR.md` that the item was not tested in this release and which release it moves to):

1. **Automated suite:** `npm test` (including `aipex/tests/budget.test.mjs` and, from Slice 9, `aipex/tests/harness-contract.test.mjs`) passes on both Node 18 and current Node.
2. **E2E disposable run:** fresh workspace + disposable `HOME` passes install, second-run idempotency, `doctor --budget`, migration from Phase 1 fixture, and `--uninstall`.
3. **Windows check:** `win32` path/EOL/shell behavior verified (at minimum unit-tested on Linux + one `win32` execution before release).
4. **Plugin manifest:** `claude plugin validate` passes where `claude` CLI is installed. The `icon` (`M14`) is not a criterion: without it the marketplace shows a generic icon, so it is added as finishing work when ready and its absence blocks nothing (owner decision 2026-11-24).
5. **Hygiene & privacy:** `git diff --check` is clean, paired docs (`CLAUDE.md`/`AGENTS.md`) pass pair-guard, and tree + `git log -p --all` grep shows zero company names, client data, credentials, or local user paths.
6. **Independent QA:** sign-off by a different model/harness than the author, plus owner approval.

`node scripts/release-check.mjs [--suite] [--json]` runs the gates that work offline (e2e, contract, sync, golden, `git diff --check`, privacy of tracked files, versions across `package.json`/`plugin.json`/`marketplace.json`/README) and prints one report; gates 3 and 6 print `OWNER` (pending the owner). It never tags, releases or publishes; exit 4 means a gate failed.

### 3.5 Parity evidence (Spec 046, slice F8)

A release is refused while a native Codex or Gemini capability is declared supported without a proof recorded on the CLI version observed.

- **What `release-check` requires (gate G5h).** Every harness of the adapter table is checked, with or without a row in the parity block of `scripts/data/harness-verification.json`; `claude` is the baseline and is exempt by name. A `preToolHook` that is anything but the boolean `false` needs native `hooks.deny` and `hooks.trust` plus a real fired-hook record `hooks.fire.preTool` (evidence `live`); the same for `sessionStart` with `hooks.sessionContext` plus `hooks.fire.sessionStart` (evidence `live`); every native entry, of the adapter or of `parity.adapters`, must be a record whose `proof` field is native. Each proof needs a recorded `cliVersion` equal to the harness row's, and a fixture that is a relative path inside `tests/fixtures/harness/<that harness>/` (no `..`), not blank, and valid JSON when it is a `.json` file (some proofs are text or Markdown excerpts). A missing, stale or unsound proof is a `fail` (exit 4), with a message in English, Portuguese or Spanish that names the harness, the capability and what is wrong, and no absolute path. Fix it by recording a probe, or by turning the flag off.
- **"The version observed" is the version recorded in the proof.** The gate compares the proof's `cliVersion` with the harness row's, both from the same data file; it never runs a CLI. Only `npm run test:live` compares the record with the CLI installed.
- **How it is tested.** `tests/release-check.test.mjs` mutates the table and the data: a true flag with no record (also on `cursor`, which has no row), a deleted `gemini` row, a flag that is a string, a `null` entry and unsound fixtures all make G5h fail (and the real tree passes). To see it by hand, set `preToolHook: true` on `codex` in `scripts/lib/harness-adapters.mjs`, run `node scripts/release-check.mjs`, then undo it.
- **Live proof (optional).** `npm run test:live` runs `tests/live-harness.test.mjs` with `AIPEX_LIVE_HARNESS=1` against the real Codex and Gemini CLIs: the CLI version equals the recorded one, `codex plugin list` and `codex mcp list` load, and the packaged Gemini extension validates and installs, all in a throwaway HOME and CODEX_HOME, with a closed proxy (nothing listens on it) and Gemini usage statistics off, with no login and no model request. Without the variable the file registers no test, so `npm test` keeps 0 skipped; it is not a release gate, it is the way to re-probe before trusting a flag after a CLI update. A launcher script that needs the real HOME can be bypassed with `AIPEX_LIVE_CODEX_BIN`.
- **No network from the Gemini CLI.** `npm test` (`tests/package.test.mjs`, when `gemini` is on the PATH) and `npm run test:live` run the real CLI; both were probed with a logging DNS in a namespace with no network: no query. The closed proxy is what stops it: Gemini 0.65.0 `extensions install` does not read `privacy.usageStatisticsEnabled` and still tries its usage telemetry, which fails on the proxy. Re-probe after a CLI update. `npm` itself may look for its own update; that is npm, not these tests.
- **Golden.** `tests/fixtures/harness-golden.json` is regenerated only with `AIPEX_UPDATE_GOLDEN=1` through `tests/harness-contract.test.mjs`. The old mismatch with a tagged release was a test that depended on the checkout (it printed the tag form when HEAD carried `aipex-v*`); it was fixed in its own change (PARITY-F1) by pinning the "no tag" answer, and F8 re-checked it on a clone with the tag on HEAD (46 of 46 pass). It is not a baseline exception.
- **No slice is "done" before the owner validates it**, and the evidence is attached to the task at the verified commit.

## 4. Limits

- Verification scripts MUST NOT require network access, live paid API keys, or a real Agentistics server; external CLIs and MCPs are stubbed in automated tests.
- E2E tests MUST NOT touch the user's real `~/.aipex/`, `~/.claude/`, or global git config.
- Zero telemetry: `doctor` and verification reports stay local unless explicitly attached to a task by the operator.

## 5. Acceptance criteria

- A1. Every item in section 3.1 (Node 18, Windows, no Agentistics, Phase 1 migration, `doctor`, `--uninstall`, 2nd-run idempotency, Spec 014 budget) has a named command, pass condition, and owner spec.
- A2. Every Tier 1 harness and degradation mode in section 3.2 maps to `aipex/tests/harness-contract.test.mjs` and Spec 020.
- A3. Every Phase 2 slice (0–10) has an explicit verification gate before the next slice starts.
- A4. `config.json` uninstall (`M4`) is an explicit release/contract decision, and the plugin icon (`M14`) is explicitly recorded as finishing work that gates nothing (owner decision 2026-11-24), rather than unowned QA findings.

## 6. Test plan

| Layer | Proof |
|---|---|
| Matrix audit | Review links every row in sections 3.1–3.3 to an existing spec (`001`–`009`, `010`, `012`–`021`). |
| Automated CI/local | `npm test` on Node 18 and current Node covers unit, `aipex/tests/budget.test.mjs`, and `aipex/tests/harness-contract.test.mjs`. |
| E2E disposable script | Single disposable `HOME` script exercises Phase 1 fixture → migrate → install → 2nd run → `doctor --budget` → `--uninstall`. |
| Release checklist | Dry-run release gate verifies `claude plugin validate`, `git diff --check`, and leakage grep across `git log -p --all`; the `M14` icon is listed as finishing, never as a gate (owner decision 2026-11-24). |

## 7. Open questions

1. **Windows verification when developing on Linux/WSL:**
   *Decided by author; owner may override:* Automated unit tests for path normalization, `shell: true`, and LF line endings run on Linux in `npm test`, and at least one real `win32` Node run is required as a release gate before tagging. The `windows` job in `.github/workflows/aipex-ci.yml` (`windows-latest`, Node lts, `continue-on-error: true`) now records that run as informative evidence; the owner's approval of gate 3 is still required.
2. **Plugin icon (`M14`) blocking status:**
   *Owner decision 2026-11-24:* not blocking. The marketplace shows a generic icon when `icon` is missing; nothing technical requires it. The icon is finishing work: The icon was added on 2026-11-24 (`assets/icon.png`, `assets/icon.svg`).

## 8. Changes required elsewhere

Consolidated on 2026-11-24: document rows below are applied; code rows are tracked in [PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md), which also lists the conflicts decided by the consolidator.

- `specs/README.md:7-22`: add entries for Specs `015`–`022` (including `022-verification-release.md`) when accepted by the leader.
- `.claude-plugin/marketplace.json:5-11` and `.claude-plugin/plugin.json:1-8`: add the `icon` field and asset once created (`M14`); finishing work, not a release gate (owner decision 2026-11-24).
- `package.json:15`: ensure `npm test` (`node --test`) discovers `aipex/tests/budget.test.mjs` and `aipex/tests/harness-contract.test.mjs` as Slices 0 and 9 land.
- `aipex/scripts/role.mjs:12,238`: lower `MAX_CTX` from `10000` to `1200` (or enforce Spec 014's 1,200-character `additionalContext` cap) in Slice 0.

*Out of scope (ponytail):* Automated Windows VM provisioning, CI provider YAML, and live-network harness smoke tests against paid accounts are left out until Phase 2 slices land.
