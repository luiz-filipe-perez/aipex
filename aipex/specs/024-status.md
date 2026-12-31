# Spec 024: `aipex status`, one read-only answer to "where am I"

Status: implemented (slice 13, 2026-11-25). Lead decision (D3): approved as drafted (read-only, `--strict` exits 4, no `cli` refresh). Scope: the single command that summarizes this session's role, the effective configuration, usage-limit bands, router state, live Cortex, layout and doctor state, in about 15 lines or one JSON envelope. It owns no data: every number is read through the library its own spec defines. No code in this spec.
Related: [004](004-role-registry.md) (role), [009](009-workspace-and-i18n.md) (language), [010](010-router.md) §5 (brakes, mix, caps), [012](012-config-management.md) §2, §7.2, §8 (flags, envelope, exit codes, doctor), [015](015-state-paths-migration.md) (paths, layout), [016](016-effective-config.md) (effective object), [017](017-usage-limits.md) (bands), [018](018-leadership-handoff.md) (roles), [019](019-agentistics-adapter.md) §2, §3.1, §3.6 (adapter, hint), [023](023-cortex.md) §3.7 (`cortex status`).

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

Spec 019 §3.6 lets the Agentistics hint end `aipex status`, `aipex limits` and `aipex doctor`, but no spec defines `aipex status`. Today the person (or a coordinator at check-in) runs five commands to learn: what role is this session, which config is in force, how much quota is left, what the router would do now, is a Cortex live, and is the install healthy. Each answer already exists in some spec; the gap is one place that composes them without rebuilding any of them.

## 2. Principles

1. **Read-only.** `status` changes no config, role, ledger or limits file. Its only write is the hint state of 019 §3.6 (`~/.aipex/state/hints.json`), and only when that rule allows a hint.
2. **Compose, never recompute.** Each section calls the library of its owner spec: `sessionId()` and the registry (004), `loadEffectiveConfig` (016), stored observations and `band` (017), `routerStatus` (010 §5), the `cortex status` function (023 §3.7), `layout.json` (015 §4), the doctor checks (012 §8). A second reading of any fact is a bug.
3. **Works alone.** Every section degrades to `absent` or `unavailable` with a reason; one failing section never fails the command (019 principle 1).
4. **Scripts never speak MCP** (019 principle 2). With the adapter active `status` shows only what S1 and S2 give locally; the skill may add MCP facts in its own words after reading the JSON.
5. **Short by default, complete in JSON.** Human output fits ~15 lines; the JSON carries everything, with the section data of the owner commands, not a copy of their text.
6. **No new state, no new cost.** No state file besides `hints.json`; no network; adds 0 characters to any injected context (014).

## 3. Contract

### 3.1 Invocation

`aipex status [--session ID] [--no-probe] [--strict] [--quiet] [--json]`

| Flag | Effect |
|---|---|
| `--session ID` | role of that session; default `sessionId()` (004, 019 §3.2) |
| `--no-probe` | skip the one `agentop session ls --json` call (S2); live counts then show `unknown` |
| `--strict` | exit 4 when doctor finds any warning or error (otherwise findings never change the exit code, §3.5) |
| `--quiet` | print only the first line (the verdict, §3.3); no hint |
| `--json` | the 012 §2.1 envelope, `command: "status"`, no hint, no colour |

Outside a workspace, `status` still runs: workspace sections are `absent`, user sections show. Language follows 009 (`AIPEX_LANG`, then `LANG`, English fallback); messages are ids `ST_*` in the 012 §7.2 catalog, en and pt.

### 3.2 Sections and sources

Each section is `{ "state": "ok" | "absent" | "unavailable" | "skipped", "reason": id | null, ... }`.

| Section | Reads | Content | `absent` / `unavailable` when |
|---|---|---|---|
| `role` | registry record of the session (004) | `role`, `product`, `front`, `superior`, `task`, `handoffDoc`; `inherited` if present; role `none` when no record | no session id: `absent`, reason `NO_SESSION` |
| `config` | effective object (016 §3.2) | `preset`, `policy.profile`, exact `policy.leadership.mode`, enabled harnesses, count of `overrides.active` with the next expiry, and `fingerprint` from `effective.fingerprint` rendered as `sha256:<first 8 hex of the digest payload>` | no config: `absent`; invalid: `unavailable`, `CONFIG_INVALID` |
| `limits` | stored observations (017 §3.10 `--no-probe` behaviour) plus `band` | per account: label, binding window, percent left, capacity units left, band `clear\|limit\|minimum\|blocked\|unknown`, freshness (`fresh\|stale\|none`), `blocked` | no accounts declared: `absent` |
| `router` | the pure `routerStatus` function defined by 010 §5, given `ledgerSummary`, the stored limits and the effective policy | live fronts (live leader records), caps (`parallel.max` and used), brakes that would fire now (with code, e.g. `BRAKE_LIMIT`), bucket mix against target per harness, `LEDGER_BLIND_SPOT` | no ledger: `absent` (mix and spend `null`; human line `no routed work yet` when reason is `NO_LEDGER` and config is set, amendment 2026-12-09, see 038 R1); no effective config: `unavailable` |
| `cortex` | the `cortex status` library function (023 §3.7) | live count and caps, consults in 14 days, tokens, band, nudge code | no ledger: `absent` |
| `layout` | `layout.json` of workspace and user tree (015 §4) | `workspace` and `user` layout numbers, `migrationPending: bool` (older than the code's layout), `LEGACY_PATH_PRESENT` flag | no `layout.json`: layout `0`, `migrationPending: true` |
| `doctor` | the fixed in-process doctor check set below (012 §8, 015 §4.5) | counts `{ error, warn, info }`, ids of the first three errors then warnings, `skipped` count | a check branch needs a subprocess: counted in `skipped`, never run |
| `ledger` (amendment, 011 §3.7) | router ledger and `value.jsonl`, read-only | `{ tasks, value: { enabled, entries, before, after }, ready }`: `tasks` = routed outcomes, `ready` = both value groups at or above `value.minSample` | no workspace and no value file: `absent`; never changes the verdict |
| `agentistics` | effective `agentistics.mode` and signals S1, S2 (019 §3.1) | `state: active\|absent\|unavailable`, `mode`, `detected: bool`, `signals: { S1: bool, S2: bool\|skipped }`, `liveSessions` (from S2 or `unknown`) | mode `off`: `state: absent`; no `agentop`: `signals.S2: false`, no warning in `auto`, warning in `on` (`AGENTISTICS_UNAVAILABLE`) |

"Live fronts" counts leader and manager records whose id is in `liveIds()` (004, 019 §3.2); without S2 it uses the same unconfigured fallback `roster` uses and the field carries `"basis": "registry"` so a stale record is not mistaken for a live one.

The router owner exposes one pure composition API for this section: `routerStatus({ effective, limits, ledgerSummary, liveFronts, now })`. It calls the existing 010 §5 pure band, cap, brake and mix rules and returns the complete router projection (`liveFronts`, `caps`, `brakes`, `mix` and ledger warnings). It reads no files, environment, clock or network and performs no subprocess work; `now` is an explicit input. The status implementation calls `routerStatus` once and contains no brake arithmetic or band comparisons of its own.

The Cortex section is a projection, not a reimplementation: it calls the 023 §3.7 status function and copies its complete JSON `data` projection field-for-field, recursively. That includes every current field (`live`, `caps`, `consults`, `tokens`, `band` and `nudge`) and any cost/estimated subfields; future fields added to that owner schema are not silently dropped.

The in-process doctor allowlist is fixed for this spec: `CONFLICT_LAYERS`, `WORKSPACE_LOOSENS`, `CATALOG_GAP`, the local-file part of `CATALOG_STALE` (catalog age), `PLANS_STALE`, `BILLING_UNKNOWN`, `CAPACITY_UNKNOWN`, `LIMITS_STALE`, `ACCOUNT_UNMAPPED`, `PRICE_INVERSION_AHEAD`, `HARNESS_UNPROFILED`, `RUNG_ORPHAN`, `CLI_DEFAULT_EXPENSIVE`, `OVERRIDE_EXPIRING`, `OVERRIDE_RAISING_ACTIVE`, `CLOCK_SKEW`, `EXEC_IN_SHARED`, `SECRET_IN_CONFIG`, `ENV_BILLING_TRAP`, `SCHEMA_OLD`, `JOURNAL_BROKEN`, `LEGACY_PATH_PRESENT` and `STRAY_USER_ROLES`. The CLI-model discovery branch of `CATALOG_STALE`, if requested by the general doctor, is a skipped subprocess branch; no `--fast` mode is added.

### 3.2.1 Integration and native hooks (Spec 046 F4 and F5, additive)

`data.nativeHooks` (F4) lists the harnesses whose native hooks AIPEx installed. `data.integration` (F5, `aipex/integration/1`) is the full per-harness report of [046](046-harness-parity.md) "Integration report": CLI version, instruction block, hooks and trust, roles/skills, MCP and plugin COUNTS, Git hook path and next step. It is the same object `aipex doctor --integration --json` prints (one source). In human output each harness AIPEx touched gets one `Integration:` line (and a `Next:` line per remedy). It never changes the verdict or the exit code, never prints an env value, URL, server name or absolute path, and `--version` of a CLI is the only process it starts (killed after 3 s). The `Doctor:` line lists each finding id once.

Status and `doctor --integration` use the same `--version` time limit. `Integration:` and `Next:` lines come from the same object: a next step is a command that exists, or a manual step naming a workspace-relative file and the commands to run after it (Spec 046 "Integration report"). The `Hooks:` line lists a harness only while EVERY AIPEx hook item is really in its hooks file (one removed or edited item drops the line, and the integration state is `partial`).

### 3.3 Human output

First line is the verdict, the rest are one line per section, in this order, each starting with a fixed label (`Role`, `Config`, `Limits`, `Router`, `Cortex`, `Ledger`, `Layout`, `Doctor`, `Agentistics`). Absent sections print `<Label>: not set up` once (amendment 2026-12-09: except a router absent only for `NO_LEDGER` with config set, which prints `no routed work yet` and does not trigger `Next: aipex init`); limits print at most four accounts then `+N more, see aipex limits`. Amendment (038 R9): with accounts declared, an empty role, router, cortex or ledger says what is empty (`none (no role declared yet)`, `no routed work yet`, `no consults yet`, `no tasks yet`) instead of `not set up`. Every human account line includes freshness: `fresh` with its age, `stale` with its age, or `none (no reading)`; a no-reading line also states the reason when no routed work explains it.

```
Status: attention (1 account near its limit, 2 warnings)
Role: leader of Checkout/Front A, since 09:12, task t-91
Config: moderate preset, balanced profile, 1 temporary override until Fri 18:00
Limits: personal plan 38% left in 5h (1.9 of 5 units) clear, fresh 7 min
Limits: team credits no reading, unknown, none (no reading; no routed work, Spec 016)
Router: 2 live fronts, parallel 2 of 3, brake limit on h-a (5h), mix on target
Cortex: 1 live of 1, nudge none
Layout: current, no migration pending
Doctor: 0 errors, 2 warnings (CAPACITY_UNKNOWN, LIMITS_STALE), run aipex doctor
Agentistics: not detected
Tip: Agentistics adds live session liveness, task rollups and quota meters to AIPEx. Turn this tip off: aipex hints off
```

Verdict word: `ok` when every present section is clear and doctor has no warnings or errors; `attention` for any warning, a `limit` band or a pending migration; `blocked` for any `blocked` band (a provider block, Spec 017 §3.7), `policy.pause`, error finding or invalid config; a `minimum` band is `attention`, because AIPEx decelerates there and never stops on its own (owner decision 2026-11-25). The word is for reading, never for exit codes (§3.5). No colour beyond the normal output; no progress or animation.

### 3.4 JSON

```json
{ "ok": true, "command": "status", "schemaVersion": 1,
  "data": { "schema": "aipex/status/1", "now": "2026-11-24T14:00:00Z", "verdict": "attention",
    "role": {...}, "config": {...}, "limits": {...}, "router": {...},
    "cortex": {...}, "layout": {...}, "doctor": {...}, "agentistics": {...} },
  "warnings": [], "errors": [], "needsApproval": null }
```

`ok` is `true` even when `verdict` is `blocked`: `ok` says the command ran, `verdict` says what it found. `ok: false` only for exit 1, 2 or 3. `needsApproval` is always `null`. `now` comes from `AIPEX_NOW` when set. The `data` keys are the §3.2 sections; field names inside reuse the owner specs' names unchanged (`band`, `remainingPct`, `fingerprint`, `LEDGER_BLIND_SPOT`). Every human limits line also prints its freshness: `fresh` with age, `stale` with age, or `none (no reading)`; no-reading lines retain the reason when no routed work explains the absence.

### 3.5 Exit codes (012 §2.2)

| Code | When |
|---|---|
| 0 | the command ran, whatever it found (also verdict `attention` or `blocked`) |
| 1 | unexpected error outside a section |
| 2 | usage error (unknown flag, bad `--session`) |
| 3 | `--session` names a record that fails the 004 schema |
| 4 | only with `--strict`: doctor found a warning or error; ordinary `status` keeps exit 0 (explicit 012 §2.2 exception) |

Codes 5 and 6 are not used.

### 3.6 Agentistics hint

After the human output, and only there, the rule of 019 §3.6 applies unchanged: interactive TTY, no `--json`, no `--quiet`, Agentistics not detected by S1 or S2, `hints.agentistics` on, `agentistics.mode` not `off`, cadence by `hints.periodDays` against `now`. `status` is the only place that writes `hints.json`, through the same function as `limits` and `doctor`; a showing in one command counts for the others.

With `--no-probe`, S1 is still read, but S2 is not attempted and is represented as `signals.S2: "skipped"`; `liveSessions` is `"unknown"`, and `detected` may still be true when S1 is true. This suppression does not create `AGENTISTICS_UNAVAILABLE`.

## 4. Limits

- **Time:** no network. The S2 probe is the only subprocess: `execFileSync`, no shell, 5 s hard timeout (019 S2), run once per call, skipped by `--no-probe`, `agentistics.mode: "off"` or a missing `agentop`. Everything else is local file reads; target under 300 ms without the probe, on a ledger of 10,000 lines (the ledger summary reads the window needed, never the whole file twice).
- **Writes:** none, except `hints.json` (§3.6), confined by `assertWritable` (015 §3.7). Nothing under `.aipe/`. No lock is taken.
- **No new state file, no cache.** Each call rebuilds from the sources, as 016 §3.1 does for the effective object.
- **Output:** human at most 15 lines before the hint (9 section lines plus up to 4 extra account lines, plus the verdict, plus a possible `Router` second line); JSON bounded by the owner commands' own caps (at most 3 doctor ids, at most 16 accounts).
- **Context:** 0 characters in `SessionStart`, skills or hooks. A leader's check-in may call it; it is never injected.
- **Secrets and ids:** accounts show `label`, never the hashed id's source or any credential; `agentop` output is reduced to counts.

## 5. Acceptance criteria

- ST1. `aipex status --json` in a fully set-up workspace returns the 012 §2.1 envelope with `command: "status"`, `data.schema: "aipex/status/1"` and the eight sections; exit 0.
- ST2. Human output of the same fixture is at most 15 lines, one section per line in the §3.3 order, in English; with `AIPEX_LANG=pt` every label and sentence is Portuguese and no `ST_*` id shows.
- ST3. `status` writes no file in a fixture without hints: file tree and mtimes under workspace and user trees are identical before and after.
- ST4. Outside a workspace with a user config, exit 0; workspace sections are `absent` with a reason, and the user-level ones still show.
- ST5. With no `agentop` on `PATH` and `agentistics.mode: auto`, exit 0, `agentistics.detected: false`, no warning; with `mode: on` the same run adds warning `AGENTISTICS_UNAVAILABLE` and still exits 0.
- ST6. With `agentistics.mode: "off"` the S2 probe is never spawned (fake `agentop` records zero calls) and `agentistics.state` is `absent`.
- ST7. `--no-probe` spawns zero subprocesses and `router.liveFronts.basis` is `registry`.
- ST8. A probe that hangs is cut at 5 s (fake clock and fake `agentop`); the call still returns, `liveSessions` is `unknown`, exit 0.
- ST9. Each section is built by the owner's function: a test spy replaces only `routerStatus` and proves the status module calls it exactly once; the status module does not call `band`, `ledgerSummary` or any lower-level brake helper directly, and has no second router implementation (static check: no `usedPct` comparison or brake arithmetic in the status module).
- ST10. A corrupt `limits.json` makes `limits` `unavailable` (`LIMITS_UNREADABLE`) while the other sections stay `ok` and exit stays 0.
- ST11. Verdict is `blocked` with one account in band `blocked`, `attention` with one in `limit` or `minimum` or one doctor warning, `ok` with none; exit 0 in all three; `--strict` gives exit 4 for the last two only when doctor has a finding.
- ST12. `status` shows band `unknown` for an account with no reading and says no routed work goes there; it never prints a plan size inferred from billing (017 §3.1, D7).
- ST13. With a live Cortex in the fixture ledger, the entire `status.data.cortex` projection equals the complete `aipex cortex status --json` `data` object field-for-field, recursively (including `live`, `caps`, `consults`, `tokens`, `band`, `nudge` and all cost/estimated subfields).
- ST14. `layout` reports `migrationPending: true` for a phase 1 fixture (no `layout.json`) and `false` after `aipex migrate`; `doctor` includes `LEGACY_PATH_PRESENT` when the legacy mod folder still exists (015 §4.5).
- ST15. The hint appears once after `status` on a TTY with Agentistics absent, then not for `hints.periodDays` (fake clock), never with `--json` or `--quiet`, and a hint shown by `aipex limits` counts toward the same period.
- ST16. `--quiet` prints exactly one line (the verdict) and exit 0; `--json` stdout parses as one JSON value with nothing before or after it.
- ST17. An invalid `--session` record exits 3; an unknown flag exits 2 with the usage line.
- ST18. With a ledger of 10,000 lines the call completes under 300 ms in the budget test (no probe); the status module imports no network or MCP client.

## 6. Test plan

Suite `aipex/tests/status.test.mjs` plus fixtures `aipex/tests/fixtures/status/` (invented accounts only: `h-a` personal plan on `plan-m` with 1.9 of 5 units, `h-b` team credits with no reading, `h-c` free; invented session ids `s-aaa` leader, `s-bbb` worker; workspace `ws-test`). Run with the fixed clock `AIPEX_NOW=2026-11-24T14:00:00Z`, `HOME` and workspace in temp folders, a fake `agentop` on `PATH` that prints a canned `session ls --json`, sleeps (for ST8), or is absent.

| Layer | What it covers |
|---|---|
| Fixtures | one fully set-up workspace; one phase 1 workspace without `layout.json`; one with a live Cortex line in the ledger; one with a corrupt `limits.json`; one with a temporary override that expires at +2 h |
| Unit | verdict function over section states; truncation of accounts (4 shown, `+N more`); ordering of sections; message catalog has an `ST_*` id for every human sentence in en and pt |
| Contract | ST1, ST16: JSON envelope against the 012 schema; ST9: spy only on `routerStatus` plus a static check that the status module has no brake or band arithmetic; ST13: recursive field-for-field Cortex projection |
| Behavior | ST2 to ST8, ST10 to ST15, ST17 through the CLI with exit codes; ST3 by tree snapshot; ST15 by moving the fake clock past `periodDays` |
| Budget | ST18 and the 15-line cap, with a 10,000-line ledger fixture generated by the test |

The suite runs under `node --test` with the rest of `aipex/tests/` (022 §8). Mutation checks: removing the `hints.json` write guard fails ST15; making doctor count `skipped` as findings fails ST11.

## 7. Open questions

1. **Should a warning ever make exit non-zero by default?** Proposed: no. `status` is informational and a leader's check-in calls it; only `--strict` returns 4. Cheap to flip later because the flag exists.
2. **Does `status` run the `cli` limits readers (017 §3.2)?** Proposed: never; it reads stored observations and shows their age. `aipex limits` without `--no-probe` is the command that refreshes. Keeps the 300 ms bound and the "no probe slower than S2" rule.
3. **Which doctor checks run in `status`?** Fixed decision: `status` runs the §3.2 allowlist in the same process, with no doctor subprocess and no new `--fast` flag. The allowlist is `CONFLICT_LAYERS`, `WORKSPACE_LOOSENS`, `CATALOG_GAP`, local-file `CATALOG_STALE` (catalog age only), `PLANS_STALE`, `BILLING_UNKNOWN`, `CAPACITY_UNKNOWN`, `LIMITS_STALE`, `ACCOUNT_UNMAPPED`, `PRICE_INVERSION_AHEAD`, `HARNESS_UNPROFILED`, `RUNG_ORPHAN`, `CLI_DEFAULT_EXPENSIVE`, `OVERRIDE_EXPIRING`, `OVERRIDE_RAISING_ACTIVE`, `CLOCK_SKEW`, `EXEC_IN_SHARED`, `SECRET_IN_CONFIG`, `ENV_BILLING_TRAP`, `SCHEMA_OLD`, `JOURNAL_BROKEN`, `LEGACY_PATH_PRESENT` and `STRAY_USER_ROLES`. A subprocess-backed branch not in that set is skipped and counted; it is never launched by `status`.
4. **Does a leader's check-in (`aipex/method/leadership.md §5`) call `aipex status` or keep its own lines?** Proposed: the check-in names `aipex status --json` and quotes `verdict` plus the limits and cortex lines, so the two never drift. Method text changes ship with the slice.
5. **Where do MCP-only facts (task rollup, session group) appear?** Proposed: nowhere in the script. The `agentistics` skill appends them to its own reply after reading `status --json`, consistent with principle 4.

## 8. Changes required elsewhere

Document half (this spec's own commit):

| File | Change |
|---|---|
| `README.md` "What's inside" | add a line: `aipex status`, one command that answers where am I (spec 024, draft until coded) |
| `specs/README.md` | add the row `[024](024-status.md) | aipex status, the where-am-I command | draft` and extend the "specs 015-023" sentence to 015-024 |

Code half (rows to add to `PHASE2-CODE-CHANGES.md`, slice 13, proposed; each slice still passes the 022 §3.3 gate and, being read-only, can ship after slices 1, 4 and 11 that it reads from):

| File:line | Change | Owner spec | Slice |
|---|---|---|---|
| new `aipex/scripts/status.mjs`, command `aipex status` | the eight sections of §3.2, verdict, human and JSON output, `--no-probe`, `--strict`, `--quiet` | 024 §3 | 13 |
| new `aipex/tests/status.test.mjs`, `aipex/tests/fixtures/status/` | ST1 to ST18 | 024 §5, §6 | 13 |
| `aipex/scripts/hints.mjs` and `aipex/scripts/lib/hints-io.mjs` (the 019 hint module) | one shared `maybeHint(command, ctx)` used by `status`, `limits`, `doctor` | 019 §3.6, 024 §3.6 | 13 |
| message catalog (012 §7.2) | `ST_*` ids, en and pt | 024 §3.3 | 13 |
| `aipex/method/leadership.md` §5 | check-in quotes `aipex status --json` (Open question 4) | 024 §7 | 13 |
| `specs/022-verification-release.md` §3.3 | list slice 13 and add ST1 to ST18 to the matrix | 022 | 13 |
