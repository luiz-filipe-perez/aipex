# AIPEx

AIPEx is an add-on for AIPe with role context, specialist resolution, method
documents, skills and a multi-harness installer.

## Start here

- Read [README.md](README.md) for installation and runtime layout.
- Read [specs/README.md](specs/README.md) for implementation contracts.
- Read the relevant `method/` document before dispatching work.
- Specs-first: update or add a spec before changing a contract.

## Tests

Run `npm test` from the `aipex/` folder (the repository root is the AIPe tree, `specs/029-fork-of-aipe.md`). Tests use Node's built-in test runner;
the package requires Node 18 or newer, so run the suite on Node 18 and on current Node.
`tests/budget.test.mjs` enforces the caps of `specs/014-token-budget.md`. A test that
installs, migrates or purges sets `HOME`, `AIPEX_HOME` and the workspace to temp folders
it creates; configuration tests do the same through `tests/config-fixture.mjs` and pin the
clock with `AIPEX_NOW`. Approval tokens (`scripts/lib/approvals.mjs`) honor `AIPEX_NOW` and `now` only when the env carries `NODE_TEST_CONTEXT` (set by `node --test`); a test that spawns without it must add it, otherwise the real clock is used (spec 012 §4.3). Golden objects in `tests/fixtures/effective/` are rewritten with
`AIPEX_UPDATE_GOLDEN=1 node --test tests/config-cli.test.mjs`; review the diff before committing.
Run `git diff --check` before committing.

## Rules

- `role.mjs inherit` and `aipex agentistics handoff` print a Spec 012 envelope on stdout for every exit code; human text goes to stderr.
- `aipex limits` and `aipex doctor` print a Spec 012 envelope with `--json`; `band`, `selectLimit`, `priceAt` and `costOrder` live in `scripts/lib/limits-core.mjs` and stay pure (the router imports `band`); billing and capacity are copied from the account, never set from a reading; state only in `~/.aipex/state/limits.json`.
- Agentistics-only files and tips (spec 019): `scripts/lib/nay-io.mjs` writes `.aipex/nay/` only from `role.mjs set|inherit` while S1 or S2 is detected and `agentistics.mode` is not `off`; `scripts/lib/hints-io.mjs` prints the tip (end of plain `limits` and `doctor` on a terminal, never with `--json`/`--quiet`, state written before printing, a bad state shows nothing); `aipex hints off` edits the user config. Never add either to SessionStart.
- `aipex route` prints a Spec 012 envelope with `--json`; `route` in `scripts/lib/route-core.mjs` stays pure (no fs, env or clock; `tests/router.test.mjs` stubs them to throw). No model name in `scripts/` outside `scripts/data/` (`tests/catalog.test.mjs`). Router fixtures use invented harnesses and models (`tests/fixtures/router/`); the guard hook (`scripts/guard.mjs`) allows input it cannot read. F2 (slice 7): `ledgerSummary` is the sixth pure input of `route`, built by the shell with `scripts/lib/ledger-core.mjs` (pure; also the 017 `ledger` origin); `aipex route outcome` is the only spend line. F3 (slice 8): `route` wraps the section 3 + F2 body (`routeBase`) with the escalation ladder; the shell reads `--prev <id>` and its outcome from the ledger and passes `previous`, so `route` never reads the ledger. Properties in `tests/router-f3.test.mjs` run over a generated space with fixed seeds. Never stop (owner decision 2026-11-25): no automatic brake removes work; band `minimum` runs at one front and one class down, exit 11 is a wait (a front or `brake.until`), and exit 14 is only the owner's order (`policy.pause`, a spend cap).
- `aipex cortex` (slice 11, spec 023): rules live in `scripts/lib/cortex-core.mjs` (pure: caps, gates, day ceiling, rollups, nudge, report shape); `scripts/cortex.mjs` routes in-process with `routeInputs` from `scripts/route.mjs`, holds `router/ledger.lock` while it re-checks and appends, and writes only `.aipex/cortex/<id>/`, the ledger and, for `hire`, persona files (slice 12 adds `adopt`, which copies one draft to a new workspace path and never commits, and `prune`, which removes only closed consult folders through `removeTreeGuarded` in `safe-fs.mjs`; `approve` refuses the consult's own caller). The label comes from `term.cortex` (`scripts/lib/config-i18n.mjs`), never spelled in a message (A13 in `tests/cortex.test.mjs`). Fixtures in `tests/fixtures/cortex/`; the suite fixes `TZ` so the day ceiling is tested off UTC days.
- `aipex status` (slice 13, spec 024): `scripts/status.mjs` is read-only (only `hints.json` via `hints-io.mjs` on a TTY) and composes owner functions (`routerStatus` in `scripts/lib/route-core.mjs`, `storedLimits` in `scripts/limits.mjs`, `statusCmd` in `scripts/cortex.mjs`, `limitsFindings`/`pathFindings` in `scripts/doctor.mjs`); `--strict` exits 4 on doctor warnings or errors, ordinary `status` exits 0.
- `aipex runtime gc` (spec 025): `scripts/runtime-gc.mjs` is dry-run by default (`--yes` to remove), removes only manifest-listed files via `removeListed` (`safe-fs.mjs`) after `lstat` symlink checks, and tracks pins/guards in `~/.aipex/state/runtime-pins.json` (`scripts/lib/runtime-pins.mjs`).
- `aipex spend` (spec 011): `scripts/spend.mjs` (`spend` / `spend report`) is read-only; pure `referenceCost`, `proratedFee`, `spendView`, `idleTokensOf` and `hardLimitSpend` live in `scripts/lib/spend-core.mjs` (no fs/env/clock).
- `aipex sync-upstream` (spec 026): `scripts/sync-upstream.mjs` is read-only over `.aipe/`, uses `loadProposalConfig` (default+workspace, `--include-user` opt-in), pure `scripts/lib/upstream-render.mjs`, and writes only `.aipex/upstream/{model-policy.proposed.yaml,execution-policy.proposed.yaml,sync.diff}` when bytes change.
- `aipex value` (spec 028): `scripts/value.mjs` is the sole writer of `userPath(env, 'value')` (`state/value.jsonl`, guarded by `state/value.lock`), pure `scripts/lib/value-core.mjs` (no fs/env/clock), `value.enabled` opt-in at user layer only, and `value record` requires terminal or `AIPEX_HUMAN_APPROVAL` token.
- `aipex init` and `aipex account add` (slice 6) write only the user layer, through `scripts/lib/config-write.mjs` (journal first, one change id, `via: init`). The question about how an account is paid has no default and is never filled from a harness name, plan label, environment, key shape or file (`tests/onboard-safety.test.mjs` searches the code for it). `aipex pause` and `aipex resume` (`scripts/pause.mjs`, spec 012 §2.3) use the same writer and the same owner yes (confirm or token); without either they exit 5 `OWNER_ORDER_REQUIRED`. Tests feed prompts through an injected `input` list and the approval token through an injected `terminal`; temp HOME, workspace and PATH come from `tests/onboard-fixture.mjs`.
- No test reaches the real Agentistics: spawn scripts with `isolatedEnv()` or `fakeAgentop()` from
  `tests/fixtures/agentistics/env.mjs` (no `AGENTOP_MANAGED_ID`, no real `agentop` on `PATH`); handoff tests use
  the fake adapter in `tests/fixtures/agentistics/fake-adapter.mjs`.

- Describe behavior from code and cite `file:line` in specs.
- Keep fixed context and managed blocks within `specs/014-token-budget.md` limits.
- Load only the method/skill section relevant to the current task.
- Never write outside this repository unless the installer explicitly targets a
  user runtime or a caller has authorized that target.
- AIPEx state lives only in `.aipex/` and `~/.aipex/`; `.aipe/` is AIPe's and
  read-only (`specs/015-state-paths-migration.md`). Build every state path with
  `scripts/lib/paths.mjs` and call its `assertWritable` before any write;
  `tests/paths.test.mjs` fails on a hand-built path.
- Do not commit secrets, credentials, `.env` files or real customer/business data.
- Keep paired instruction files synchronized when both exist; the pre-commit
  pair guard may block a partial change.
- Workers follow their brief and report to the session that opened them.
- Do not push, open a PR or publish without explicit owner authorization.

The repository is MIT-licensed and has no external runtime dependencies.
