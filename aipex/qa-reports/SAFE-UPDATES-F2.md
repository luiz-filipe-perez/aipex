# QA report: safe updates, slice F2 (spec 044 section 4, R8-R13)

Verdict: delivered for review. Suite green on Node 24 (1296 of 1296) and Node 18 (1296 of 1296), 0 skipped, run with `agentop run --rm -- npm test`.

## What changed
- `install.mjs`: `--version` / `version` (+ `--json`), `--ref <aipex-vX.Y.Z|latest>`, `--rollback [--with-state] [--dry-run]`, backup before installing over an existing install, runtime built in a staging folder and swapped in, plugin marketplace pinned with `#<tag>` when run from a release; every write goes through the guarded helpers.
- New `scripts/lib/install-safety.mjs` (backup, runtime preserve, pointer) and `scripts/lib/install-version.mjs` (origin of a tree).
- `status`: `Version:` line (en/pt/es), `version` and `versionFrom` in `--json` (additive).
- `paths.mjs` + spec 015 section 3.2: rows `state/runtime-current.json`, `backups/`, `src/`. Golden file refreshed (new files only).
- Spec 044 section 4; CHANGELOG [Unreleased] with Breaking / Migration; README, README.pt-BR, GETTING-STARTED, GUIA-INICIO, PRIMEROS-PASOS (install a release, update, go back).
- Tests: new `tests/safe-install.test.mjs` (12 tests); `upgrade-from-tag.test.mjs` now also checks the backup hashes after updating from the previous tag and a `--rollback --with-state`.

## Decisions
- Runtime never overwritten: the old folder becomes `<version>-prev.<hash>` (valid semver prerelease, so `runtime-gc`, pins and `paths.mjs` needed no change; gc treats it as an old unpinned version and keeps it). `runtime/current` pointer is `state/runtime-current.json`.
- Rollback restores code only unless `--with-state`; the current state is saved first.
- The runtime manifest records `origin.installer` only for a fetched release (relative to `~/.aipex`), because a generated file may not carry the clone's absolute path (test 3.3.3). From a checkout, rollback leaves the shim alone and says so.
- Plugin: the Claude CLI (2.1.340, throwaway HOME) accepts `owner/repo#<ref>` (an unknown ref fails to clone), so the plugin is pinned to the tag. No flag was invented.

## Mutations (each reverted with `git checkout`)
- R11 (runtime kept): the old folder deleted instead of renamed -> `R11` fails (and the two rollback tests).
- R10 (backup): `makeBackup` returns nothing -> 5 `R10`/`R12 --with-state` tests fail.
- R12 (rollback): the pre-commit guard not repointed -> the rollback test fails.

## Open points
- The public GitHub repository had no `.claude-plugin/marketplace.json` at its root when checked (it lives in `aipex/.claude-plugin/`), so `claude plugin marketplace add luiz-filipe-perez/aipex` reports `manifest_missing`, with or without a ref. A packaging fix, outside this slice; the claude plugin step was not exercised for real.
- `--ref` needs network and `git`; tested against a local `file://` repository (`AIPEX_REPO_URL`), not GitHub.
- Windows not run.
