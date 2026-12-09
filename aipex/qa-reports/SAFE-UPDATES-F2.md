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

## Round 2 (QA finding A1, notes N1-N6)
Suite green on Node 24 (1304 of 1304) and Node 18 (1304 of 1304 on the second run; the first run had one timing failure in `weekDigest on 50k lines`, which passes alone and on rerun), 0 skipped, `agentop run --rm -- npm test`.

- **A1** `--rollback --with-state` checks every destination file and every byte coming from the backup for a newer schema (`preflightRestore`) before the first write, before the pre-restore backup is made, and prints `rolled back runtime A -> B` last. Two tests: a current `state/hints.json` of `aipex/hints/2` and a backup that holds one: exit 3, no success line, tree hash identical before and after.
- **N1** Backup names carry milliseconds (`yyyymmdd-hhmmss.mmm`); order is by that time then a numeric counter (a new backup in the same instant gets the highest counter + 1, even when older ones were rotated away); rotation keeps the newest by that order. Test with a frozen clock and five backups.
- **N2** The "3 newest" test now checks which folders stay (the last three made).
- **N3** Any install over an existing state backs it up first. To keep "idempotent = no backup", the copy is made first without rotating and dropped at the end when the state is byte-identical (`settleBackup`); the old gate `runtimeWillChange` is gone. Test: an install that only adds the gemini harness makes a backup holding the state from before; repeating it makes none.
- **N4** `--ref` with `~/.aipex/src/<tag>` present but without the installer: `InstallError` in en/pt/es, exit 1, no stack trace, nothing in that folder touched, no `.tmp-<pid>` left (also if the final rename races).
- **N5** Spec 044 R12 and the README (en, pt-BR): a second `--rollback --with-state` restores the install's backup again; the state before the first rollback is in the `-rollback-from-` folder (same layout, copy files back by hand).
- **N6** `/.claude-plugin/marketplace.json` (name `aipex`, owner as in `aipex/.claude-plugin/marketplace.json`, one plugin `aipex`, `source: "./aipex"`); `/.claude-plugin/plugin.json` untouched (C2 of spec 035 still passes). Recorded in `UPSTREAM.md` (029 §3.3 item 3) and `sync-check` got a rule for it (its tests and the fork-sync fixtures list the new file). Spec 029 §12 item 1 says "Feito em 2026-12-09". `install.mjs` needed no change (`aipex@aipex` and `luiz-filipe-perez/aipex[#tag]` stay). Proof with Claude Code 2.1.340 in a throwaway HOME (`env -i`, own `CLAUDE_CONFIG_DIR`): `plugin marketplace add <this checkout>` and `plugin install aipex@aipex --scope user` both succeed. The clone from GitHub itself can only be proved after the push reaches the public repository.

### Mutations (each reverted)
- A1: `preflightRestore` returns at once -> both new A1 tests fail (15 pass, 2 fail).
- N2: `listBackups(env).reverse().slice(KEEP_BACKUPS)` in the rotation -> the "newest ones stay" and the same-second test fail.
