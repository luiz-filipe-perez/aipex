# Phase 2 code changes from specs 015-022

Status: draft, 2026-11-24. The code half of the "Changes required elsewhere" sections of specs 015-022.
The document half is already applied. Slices follow [Spec 022](022-verification-release.md) §3.3; each
slice passes its gate before the next starts. Line numbers are as of 2026-11-24.
Spec 023 (Cortex) rows were added later the same day; its document half is applied (slice 11, 2026-11-24), and
slice 11 is listed in Spec 022 §3.3.

## 1. Changes

| File:line | Change | Owner spec | Slice |
|---|---|---|---|
| `aipex/scripts/lib/common-workspace.mjs:35,38-40` | Move `stateDir` and `userDir` into new `aipex/scripts/lib/paths.mjs`, with one function per row of 015 §3.1-3.2 | 015 §3.7 | 0 |
| `aipex/scripts/lib/common-workspace.mjs:52-62` | `atomicWriteJson` calls `assertWritable` (refuses AIPe's workspace and user folders, after `realpath`) | 015 §3.7 | 0 |
| `aipex/scripts/lib/pair-core.mjs:11`, `aipex/install.mjs:81,149,151,188`, `aipex/scripts/role.mjs:71` | Replace hand-built `.aipex` paths with the helper | 015 §3.7 | 0 |
| new command `aipex migrate` | Layout step 0->1: lock, plan, backup, journal entry before each write, `layout.json` last, report; `--dry-run`, `--layer`, `--rollback <id>`, `--remove-legacy` | 015 §4 | 0 |
| `aipex/install.mjs:185-195` (`applyConfig`) | Run the layout step for workspace and user tree; write the nested `.aipex/.gitignore` managed block; create `workspace.json` when absent | 015 §3.4, §5 | 0 |
| `aipex/install.mjs:104-112,160-170,247-251` | Write `.aipex/manifest.json` and the runtime manifest with hashes; `--uninstall` also removes `~/.aipex/runtime/<version>/` and keeps `config.json`; new `--purge` removes only manifest files whose hash still matches, then the manifest last | 015 §5, 021 §3.3 | 0 |
| `aipex/scripts/role.mjs:12,238` | `MAX_CTX` 1,200; no silent slice; explicit over-budget diagnostic | 021 §3.2 | 0 |
| new `aipex/tests/budget.test.mjs` | Every cap of 014 §5, with +1 overflow fixtures | 021 §3.2 | 0 |
| new `aipex/tests/paths.test.mjs`, `aipex/tests/migrate-layout.test.mjs`, `aipex/tests/fixtures/paths/` | P1-P12 of 015 | 015 §8 | 0 |
| `aipex/tests/role.test.mjs:80,83,200`, `aipex/tests/install.test.mjs:73,86,92-97`, `aipex/tests/pair-guard.test.mjs:128,133,153` | Use the helper constants | 015 §10 | 0 |
| `package.json:9` (no edit) | Run `npm test` and both `aipex/bin/` shims on Node 18 LTS | 021 §3.1 | 0 |
| `package.json:15` (no edit) | `node --test` already finds `aipex/tests/*.test.mjs`; confirm new suites run | 022 §8 | 0, 9 |
| new 012 library | `loadEffectiveConfig`, `aipex config show --effective --json`, JSON Schema for `aipex/effective/1`; resolves `accounts[].capacity` from the declared `plan` and `plans.json` `capacityUnits`, converts `atPct` brakes to `reserveUnits` (owner decision 2026-11-24); normalizes each layer before the merge and merges `policy.brakes` by `(window, action)`; ignores expired overrides in memory (pruned and journaled by the next write); terminal-only single-use approval tokens in `state/approvals.json` | 016 §3.1, §6, 012 §1.3, §4.3, §5 | 1 |
| `aipex/scripts/role.mjs:13-14` | `KNOWN` gains `task`, `handoff`; `--transport`, `--status`, `--ack` on `inherit` exit 2 `ADAPTER_ONLY` (owner decision 2026-11-24, D10) | 018 §3.3 | 2 |
| `aipex/scripts/role.mjs:158-165` | `set` accepts `--task` and `--handoff` with the validation of 018 §3.2 | 018 §3.2 | 2 |
| `aipex/scripts/role.mjs:173-187` | Minimal core `inherit` per 018 §3.3: refusals (exit 5), idempotent local changes keeping `since`, `inherited: { from, at }`, JSON with `local[]` and `subordinates[]`; no step engine (owner decision 2026-11-24, D10) | 018 §3.3-3.4 | 2 |
| `aipex/tests/role.test.mjs` | Core scenarios: S1, refusals, `ADAPTER_ONLY`, idempotent rerun | 018 §6 | 2 |
| new adapter command `aipex agentistics handoff` (moved from slice 2, owner decision 2026-11-24, D10) | Step engine of 018 §3.5-3.7: plan JSON, `--status`, `--ack`, `--retry`, order guard, F1/F2 resets, two-try stuck rule, `inherited.steps`, late-Agentistics upgrade, `AGENTISTICS_ABSENT` when not detected | 018 §3.5-3.7, 019 §3.3 | 3 |
| `aipex/scripts/role.mjs:206-223` | `buildContext` adds the incomplete-handoff line, only from adapter steps (moved from slice 2, D10) | 018 §3.8 | 3 |
| new `aipex/tests/handoff.test.mjs`, fake adapter in `aipex/tests/fixtures/` | Adapter scenarios S2-S14 (moved from slice 2, D10) | 018 §6 | 3 |
| `aipex/skills/agentistics/SKILL.md` | Adapter command usage (`aipex agentistics handoff`, `--status`, `--ack`) when the code lands; `aipex/skills/leadership/SKILL.md` keeps only the method (document deferred, see section 2; D10) | 018 §8 | 3 |
| `aipex/scripts/role.mjs:119-126` | `sessionId()` falls back to `AGENTOP_MANAGED_ID` | 019 §3.1 | 3 |
| `aipex/scripts/role.mjs:109-116` | `liveIds()` falls back to `agentop session ls --json` when `agentistics.mode` is not `off` (5 s, no shell) | 019 §3.2 | 3 |
| `aipex/scripts/role.mjs:206-223` | `ROLE_MISMATCH` line when the native label disagrees | 019 §3.2 | 3 |
| adapter command `aipex agentistics handoff` | Runs only behind the 019 detector; no `--transport` flag exists (D10) | 018 §3.5, 019 §3.1 | 3 |
| new `aipex/method/agentistics-adapter.md`, `aipex/skills/agentistics/SKILL.md` | Tool tables of 019 §3.2-3.5; skill description at most 300 chars, body at most 120 lines (document deferred, see section 2) | 019 §8 | 3 |
| new `aipex/tests/agentistics-adapter.test.mjs` | Detection, result normalizer, plan-limits mapper, roster, hint gates | 019 §6 | 3 |
| new command `aipex limits` (`ingest`, `set`, `clear`) | `selectLimit`, `band` with capacity thresholds (`reserveUnits`, `atPct` scaled by `capacity.units`, cap 99; owner decision 2026-11-24), `priceAt`, `costOrder`; runs declared `cli` readers (`--no-probe`); drops only expired windows; `~/.aipex/state/limits.json` | 017 §3 | 4 |
| `aipex limits ingest --origin agentistics` | Plan-limits field mapping | 019 §3.4 | 4 |
| `aipex doctor` | `LIMITS_STALE`, `ACCOUNT_UNMAPPED`, `PRICE_INVERSION_AHEAD`, `CAPACITY_UNKNOWN` (owner decision 2026-11-24) | 017, 012 §8 | 4 |
| new `aipex/scripts/lib/route-core.mjs` | Pure `route`, classify, approval, cost; `aipex route`, `route approve`, ledger. Takes the 016 object and 017 records, never files; exits 10, 11, 12, 13 | 010 §3, §3.8, §3.9 | 5 |
| `aipex catalog show\|validate` and shipped catalog data | Catalog schema and validation; `CATALOG_GAP` finding in `doctor`; shipped `plans.json` offers carry `id` and `capacityUnits` (owner decision 2026-11-24) | 010 §3.4, §4.1, 012 §8 | 5 |
| `aipex/hooks/hooks.json:2-15` | Guard hook for explicit models, plus the 020 degradation line for harnesses without a pre-tool hook | 010 §3.10, 020 §3.2.2 | 5 |
| `aipex/skills/dispatch/SKILL.md:11-25` | First line of section 1: before any dispatch run `aipex route --kind <k>` and use only its JSON (0 dispatch with `launch`; 10 ask in one line, then `route approve`; 11 open nothing new; 12 ask the billing question; 13 fix the catalog). Keep the role table as the Claude launch target (document deferred, section 2 decision 8) | 010 §12 | 5 |
| `aipex/method/dispatch.md:13-22` | Pointer under the class table: with the router installed the class comes from `aipex route`; the table is the reasoning behind it (same deferral) | 010 §12 | 5 |
| each harness adapter | Declare `launch.command`, model argument, `effort.how` and pre-tool hook; the shipped catalog copies them | 020 §3.2.2 | 5 |
| `aipex init` | Quick and full paths, `--answers`, `account add`, exit 12; the billing question also takes the plan of a subscription (owner decision 2026-11-24) | 010 §4.2 | 6 |
| router ledger | `ledgerSummary`, brakes, mix, caps; `outcome` line and `aipex route outcome` (moved from slice 8: `caps.spend` and the 017 `ledger` origin read it) | 010 §3.9, §5 | 7 |
| router escalation | Ladder, `qa.suggested` | 010 §6 | 8 |
| new `aipex/tests/router.test.mjs`, `aipex/tests/fixtures/router/` | Deterministic route tests without live network | 010 §10 | 5-8 |
| `aipex/install.mjs:241-246` | Dispatch through a harness adapter table instead of `if/else` | 020 §8 | 8-9 |
| per-harness adapters | Declare `usage: reported \| counted \| none` and the reader | 020 §3.2.1 | 8-9 |
| new `aipex/tests/harness-contract.test.mjs` | Shared suite over Tier 1 harnesses | 020 §3.3 | 9 |
| `aipex doctor` | `LEGACY_PATH_PRESENT`, `STRAY_USER_ROLES` | 015 §4.5 | 8-9 |
| `aipex/scripts/role.mjs:158-187` | Write `.aipex/nay/roster.json` and `README.md` on `set` and `inherit` only while the Agentistics adapter is active; no `nay.*` key (owner decision 2026-11-24) | 019 §3.5 | 10 |
| `aipex status`, `limits`, `doctor` | Occasional hint, on by default, at most once per 7 days, rotating texts (`lastTextId`), `~/.aipex/state/hints.json`, alias `aipex hints off` (owner decision 2026-11-24) | 019 §3.6 | 10 |
| `aipex/scripts/role.mjs:158-165,206-223` | `set --role cortex` (superior must be a leader or manager; `--consult-id`, stored as `consultId`); Cortex SessionStart line inside the 1,200 cap | 023 §3.9 | 2 |
| `aipex/scripts/lib/resolve-core.mjs` | Role `cortex`; overlay registry `personas.cortex.yaml` in the workspace state tree; general Cortex (`repo: null`); `CORTEX_GENERAL_FALLBACK` | 023 §3.9 | 2 |
| `aipex/scripts/lib/route-core.mjs` | `--consult`, `--trigger`, `--coordinator-rung`, `--coordinator-effort`, `--away`, `--heavier-approved`: read-only launch, effort floor, `CROSS_PROVIDER` order key, `CORTEX_HEAVIER_SKIPPED`, `CORTEX_EFFORT_CAPPED`, decision field `consult` | 023 §3.4 | 5 |
| new `aipex/agents/cortex.md` | Read-only advisor role file, no fixed model | 023 §3.10, 003 | 5 |
| router ledger | `parallelLive` counts live Cortex; `ledger` adapter sums `cortex.close` usage | 023 §3.3, §3.7 | 7 |
| new command `aipex cortex` (`open`, `approve`, `close`, `status`, `hire`) | `open --id` resumes a pending consult (`pending.json`); `account` on `cortex.open`, `caller` on `cortex.approval`; caps, approval modes, brakes, brief and report shape, snapshot check, ledger lines, rollups, nudge, both transports | 023 §3.2-3.11 | 11 (gate after 5, 7 and 8) |
| new `aipex/tests/cortex.test.mjs`, `aipex/tests/fixtures/cortex/` | §6 of 023 with invented harnesses, models and repos | 023 §6 | 11 |
| `aipex/tests/harness-contract.test.mjs` | Item 3 also scans the user tree written by install; item 5 simulates no hooks, no skills or subagents, no model field per harness | 020 §3.3 | 12 |
| `aipex/scripts/cortex.mjs` `approve` | Refuse when the approving session is the consult's caller (`CORTEX_SELF_APPROVE`); trust model sentence | 023 §3.3 | 12 |
| `aipex/scripts/cortex.mjs` `close`, new `adopt` | `CORTEX_DRAFTS_LIMIT` (more than 3 drafts); `adopt --id --draft --to` copies one draft, never commits | 023 §3.6 | 12 |
| `aipex/scripts/cortex.mjs` new `prune`, `aipex/scripts/lib/safe-fs.mjs` `removeTreeGuarded` | Remove closed consult folders older than N days, nothing live, pending or outside `cortex/` | 023 §3.6 | 12 |
| `.claude-plugin/marketplace.json:5-11`, `.claude-plugin/plugin.json:1-8` | `icon` and asset once created; finishing work, not a release gate (owner decision 2026-11-24) | 021 §3.4, 022 §3.4 | finishing |
| new command `aipex status` (`aipex/scripts/lib/status.mjs`) | Read-only where-am-I: role, effective config, limits bands, router state, Cortex, layout, doctor counts, Agentistics signals; human (~15 lines) and `--json`, `--no-probe`, `--strict`, `--quiet`; shared `maybeHint` for `status`, `limits`, `doctor`; `ST_*` messages en and pt; check-in text in `aipex/method/leadership.md` §5 (proposed, awaits owner approval of 024) | 024 §3, §8 | 13 |
| new `aipex/tests/status.test.mjs`, `aipex/tests/fixtures/status/` | ST1-ST18 with invented accounts and a fake clock | 024 §5, §6 | 13 |

## 2. Decided by consolidator; owner may override

| # | Conflict | Decision |
|---|---|---|
| 1 | 015 listed `handoffs/` as git-ignored; 018 wants handoff documents committed | Committed, at `.aipex/handoffs/<product>-<front>.md`; dropped from the ignore list |
| 2 | 016 kept limits keys out of the effective object; 017 reads them from it | `limits.sources`, `limits.ttlMinutes`, `limits.paceTolerancePct` join the object; `limits.manualCaps` and `limits.cli.*` stay out |
| 3 | 017: `billing: unknown` keeps the strictest gates; 016 and D7: no routed work | 016 wins: no routed work, and the person is asked |
| 4 | Exit 4: 012 "doctor found problems"; `aipex-role inherit` "predecessor missing" (tested today) | Kept for phase-1 compatibility, scoped by command in 012 §2.2 |
| 5 | 021 named `.aipex/install-manifest.json`; 015 and 012 name `.aipex/manifest.json` | `manifest.json`, with hashes |
| 6 | 021: `--purge` removes `config.json`; 015: purge removes only files whose hash matches | Purge removes an unmodified `config.json` and keeps an edited one |
| 7 | 015 static check forbade any `.aipex` literal, also in documents | The rule covers code only |
| 8 | 018 and 019 skill and method text describes flags and a skill that do not exist yet | Method and skills state what works today plus a phase-2 pointer; the adapter handoff command (D10), `aipex/method/agentistics-adapter.md` and `aipex/skills/agentistics/SKILL.md` ship with their code |
| 9 | 017 asked 020 for a usage capability | 020 §3.2.1: every harness starts at `none` until verified live |
