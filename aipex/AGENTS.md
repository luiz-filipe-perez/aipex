# AIPEx

AIPEx is an add-on for AIPe with role context, specialist resolution, method
documents, skills and a multi-harness installer.

## Start here

- Read [README.md](README.md) for installation and runtime layout.
- Read [specs/README.md](specs/README.md) for implementation contracts.
- Read the relevant `method/` document before dispatching work.
- Specs-first: update or add a spec before changing a contract.

## Tests

Run `npm test` from the repository root. Tests use Node's built-in test runner;
the package requires Node 18 or newer. Run `git diff --check` before committing.

## Rules

- Describe behavior from code and cite `file:line` in specs.
- Keep fixed context and managed blocks within `specs/014-token-budget.md` limits.
- Load only the method/skill section relevant to the current task.
- Never write outside this repository unless the installer explicitly targets a
  user runtime or a caller has authorized that target.
- AIPEx state lives only in `.aipex/` and `~/.aipex/`; `.aipe/` is AIPe's and
  read-only (`specs/015-state-paths-migration.md`).
- Do not commit secrets, credentials, `.env` files or real customer/business data.
- Keep paired instruction files synchronized when both exist; the pre-commit
  pair guard may block a partial change.
- Workers follow their brief and report to the session that opened them.
- Do not push, open a PR or publish without explicit owner authorization.

The repository is MIT-licensed and has no external runtime dependencies.
