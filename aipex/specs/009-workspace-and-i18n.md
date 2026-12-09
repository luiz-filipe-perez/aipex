# Spec 009: Workspace discovery, environment and languages

Status: implemented (retroactive)

## Index

1. Problem
2. Contract
3. Limits
4. Acceptance criteria
5. Gaps
6. Context cost

## 1. Problem

Shared helpers define where an AIPe workspace is, which user directory is safe
to read, how JSON is written atomically and how messages choose a language.
This keeps role, resolver, pair guard and installer behavior aligned.

## 2. Contract

`findWorkspace` checks `AIPEX_WORKSPACE` first and accepts it only when it
contains `.aipe/`; otherwise it climbs from `CLAUDE_PROJECT_DIR`, then from the
current directory (`aipex/scripts/lib/common-workspace.mjs:8-25`). A missing workspace
returns `null`, not a created directory.

`stateDir(ws)` is `<workspace>/.aipex/`. `userDir` is `AIPEX_HOME` when set,
otherwise the OS home plus `.aipex`, with Windows equivalent
`%USERPROFILE%\\.aipex` (`common-workspace.mjs:35-40`). `readUserConfig` reads
only user `config.json`; malformed or missing data becomes `{}`. It is the only
source for executable `liveSessionsCommand` and `sessionIdEnv`. Planned (phase 2
slice 0): `stateDir` and `userDir` move into `aipex/scripts/lib/paths.mjs`, and
[Spec 015](015-state-paths-migration.md) owns the whole tree.

`atomicWriteJson` creates parent directories, writes a PID/time temporary file,
renames it, and removes the temporary file on error (`common-workspace.mjs:52-62`).

`common-i18n.mjs:2-10` chooses Portuguese when `AIPEX_LANG` or `LANG` starts
with `pt`, otherwise English. `makeT` falls back to English, then the key.
`pair-i18n.mjs:1-5` supplies the same `en`/`pt` choice for resolver and pair
messages. The installer has its own table and `pickLang` at `aipex/install.mjs:21-52`.

The documented environment variables are `AIPEX_LANG`, `AIPEX_SESSION_ID`,
`AIPEX_WORKSPACE`, `AIPEX_PAIR_ANY` and `AIPEX_HOME` (`README.md:48-60`).
`LANG=pt_BR.UTF-8` is accepted as a fallback language; arbitrary session-ID
variables require listing in user `sessionIdEnv`.

## 3. Limits

- Workspace config is never a source for commands; commands must be user-level argv arrays.
- `AIPEX_WORKSPACE` does not fall back upward if it points at a non-workspace.
- English is the base language and missing translations fall back to English.
- *Amendment 2026-12-09 ([043](043-three-languages.md)):* the languages are `en`, `es` and `pt`. `--lang <code>` wins; else `AIPEX_LANG`, else `LANG` / `LC_ALL`: a value starting with `es` gives Spanish, with `pt` Portuguese, anything else English. `common-i18n.mjs` holds the choice (`lang`, `langOf`, `pick`, `L`); `pair-i18n.mjs` and `install.mjs` `pickLang` call it. Where the text above says `en`/`pt`, read `en`/`es`/`pt`.
- Atomic rename protects one JSON write, not a multi-file transaction.

## 4. Acceptance criteria

Tests cover explicit and ancestor workspace discovery, `AIPEX_WORKSPACE`,
`CLAUDE_PROJECT_DIR`, user config safety, language fallback, session-ID
precedence and non-workspace silence (`aipex/tests/role.test.mjs:77-109,133-185`;
`aipex/tests/pair-guard.test.mjs:55-65`; `aipex/tests/resolve-specialist.test.mjs:88-100,193-198`).

## 5. Gaps

- There is no shared locale catalog; installer and script tables can drift.
- User config has no schema or version validation; malformed JSON is silently ignored.
- Helpers do not lock files against two simultaneous atomic writers.

## 6. Context cost

Workspace discovery emits no text. Its downstream role context is 152
characters in a workspace and zero outside it (`specs/014-token-budget.md:28-36`).
Language changes wording only; it does not alter the fixed context budget.
