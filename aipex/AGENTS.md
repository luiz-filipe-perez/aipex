# AIPEx

AIPEx is an add-on for AIPe with role context, specialist resolution, method
documents, skills and a multi-harness installer.

## Start here

- Read [README.md](README.md) for installation and runtime layout.
- Read [docs/INDEX.md](docs/INDEX.md) to find any doc, spec, skill or method; [specs/README.md](specs/README.md) has spec status.
- Read the relevant `method/` document before dispatching work.
- Specs-first: update or add a spec before changing a contract.

## Tests

Run `npm test` from the `aipex/` folder (the repository root is the AIPe tree, `specs/029-fork-of-aipe.md`). Tests use Node's built-in test runner;
the package requires Node 18 or newer, so run the suite on Node 18 and on current Node. `npm test` preloads `tests/_isolate-home.mjs`, so the whole suite runs with HOME and USERPROFILE pointed at a throwaway folder per test process (the real home is never touched; `tests/isolate-home.test.mjs` guards it).
`tests/budget.test.mjs` enforces the caps of `specs/014-token-budget.md`. A test that
installs, migrates or purges sets `HOME`, `AIPEX_HOME` and the workspace to temp folders
it creates; configuration tests do the same through `tests/config-fixture.mjs` and pin the
clock with `AIPEX_NOW`. Approval tokens (`scripts/lib/approvals.mjs`) honor `AIPEX_NOW` and `now` only when the env carries `NODE_TEST_CONTEXT` (set by `node --test`); a test that spawns without it must add it, otherwise the real clock is used (spec 012 §4.3). Golden objects in `tests/fixtures/effective/` are rewritten with
`AIPEX_UPDATE_GOLDEN=1 node --test tests/config-cli.test.mjs`; review the diff before committing.
Run `git diff --check` before committing.

## Rules

Per-command and per-module rules (router, limits, cortex, status, gc, spend, sync-upstream, value, init/pause, Agentistics tests) are in [docs/MODULE-RULES.md](docs/MODULE-RULES.md); read the entry for the command you touch.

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
