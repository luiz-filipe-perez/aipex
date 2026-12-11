# Spec 006: CLAUDE.md/AGENTS.md pair guard

Status: implemented (retroactive)

## Index

1. Problem
2. Contract
3. Limits
4. Acceptance criteria
5. Gaps
6. Context cost

## 1. Problem

The pre-commit guard prevents a declared group of instruction files from being
staged only in part. The default group is `CLAUDE.md` and `AGENTS.md`; a custom
`.aipex/config.json` can declare other groups.

## 2. Contract

`pair-guard.mjs` reads the repository root and the staged paths (with a 256 MB
buffer, so a huge commit cannot overflow it), loads the groups, and asks git
only whether the group members exist: `git --literal-pathspecs ls-files -z -- <members>`
and `ls-tree -r --name-only -z HEAD -- <members>` (files only: a folder named as a member does not count). It never lists the whole
repository, so the cost does not grow with the number of tracked files, and
member names with spaces or glob characters match literally. It then calls `check` from `aipex/scripts/lib/pair-core.mjs:1-111`. A group only
applies when at least two members exist in HEAD, the index or staged set.
Paths compare literally after backslash normalization, so nested same-name files
do not count (`pair-core.mjs:30-50`).

`loadPairs` reads `<root>/.aipex/config.json` `pairs`; missing, malformed or
invalid config falls back to `[['CLAUDE.md','AGENTS.md']]` and warns
(`pair-core.mjs:6-26`). A half-staged or half-removed group returns code 1 and a
localized stderr message with staged and missing files. `AIPEX_PAIR_ANY=1` or
`true` returns code 0 while warning that the commit is released
(`pair-core.mjs:76-111`).

The executable invokes Git with `execFileSync`; if Git cannot be read, it emits
a diagnostic and exits 0 so the guard cannot block because it is unavailable
(`aipex/scripts/pair-guard.mjs:6-27`).

The code has no normal success output and no command-line flags. Language is
selected by `AIPEX_LANG`, then `LANG`, using `en` as fallback
(`aipex/scripts/lib/pair-i18n.mjs:1-5`).

## 3. Limits

- The escape variable bypasses only this guard, not every pre-commit hook.
- A pair is whole-path and exact; it is not a content comparison.
- A repository with only one member does not trigger the default pair.
- Outside Git the guard remains quiet and returns 0.

## 4. Acceptance criteria

Tests cover pure half/full/empty decisions, path normalization, English and
Portuguese messages, escape values, staging, removal, custom pairs, invalid
config fallback, single-file repositories, non-Git directories, a repository with
20 000 tracked files (no buffer error, still blocks and passes) and members with
spaces or `*` in the name, a member named like pathspec magic (`:(top)x.md`, read
literally) and a member that is a folder (not a file of the group)
(`aipex/tests/pair-guard.test.mjs`).

## 5. Gaps

- The guard does not verify that paired files have equivalent content; synchronization is a human responsibility.
- The custom config format has no version or schema validator beyond shape checks.
- The escape is intentionally powerful and is only visible in stderr, not in a journal.

## 6. Context cost

The guard runs at commit time and injects no session context. Its localized
message is operational output, not a fixed skill description; Spec 014's
description and SessionStart ceilings do not apply.
