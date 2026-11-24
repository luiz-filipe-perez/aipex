# Phase 2 · Slice 0 plan (draft plan + critical review, merged)

Goal: freeze state paths (`.aipe/` read-only, `.aipex/` and `~/.aipex/` owned by AIPEx), ship the
idempotent layout step `0 -> 1` as `aipex migrate`, add installer manifests and `--purge`, enforce the
Spec 014 caps (1,200-character SessionStart), and prove Node 18. Rows: every slice-0 row of
`specs/PHASE2-CODE-CHANGES.md` §1. Owner specs: 015, 021, 014, 022 §3.3.

## Decisions (answers adopted from the review)

1. `aipex migrate` is dispatched inside `install.mjs` (`argv[0] === "migrate"`) and delegates to
   `scripts/migrate.mjs`; no new `bin/` shim. Unknown flags still exit 2.
2. `migrate.mjs` appends minimal `aipex/journal/1` lines itself (`actor: {kind: "migration", label: "cli"}`),
   journal first, then the file; a journal failure aborts before the write. Slice 1's library reads the same file.
3. Over-budget SessionStart: valid JSON, exit 0, one explicit `OVER_BUDGET` line with actual, limit and
   excess instead of the context, the same diagnostic on stderr. Never a silent slice.
4. `paths.mjs` owns every path, including the display and shell forms (`~/.aipex/runtime/<v>`,
   `${AIPEX_HOME:-$HOME/.aipex}/...`, `~/.aipex/config.json`); code outside it has zero `.aipex` literals.
5. P12 is covered by `upstreamDir(ws)` plus `assertWritable` refusing `.aipe/*-policy.yaml`;
   `aipex sync-upstream` stays in slice 5.

## Steps (TDD; commit at each green step)

1. **Paths and write guard.** New `scripts/lib/paths.mjs`: `aipeDir`, `stateDir`, `userDir`, `aipeHomeDir`,
   one entry per row of 015 §3.1/3.2 (`wsPath`, `userPath`), `upstreamDir`, `runtimeDir`, display helpers,
   `assertWritable` (any `.aipe` segment, lexical and after `realpath` of the nearest existing ancestor;
   case-insensitive and `\` aware on win32). `common-workspace.mjs` re-exports `stateDir`/`userDir` and
   `atomicWriteJson` calls the guard; so do every installer write and every migrate write.
   Replace literals in `pair-core.mjs`, `role.mjs` (incl. messages), `install.mjs` (incl. `.aipe` marker checks).
   Test `tests/paths.test.mjs`: rows vs spec tables (P1), guard cases (P11, P12), static scan of 015 §4.5
   with split scope: `.aipe/mod` and `~/.aipe` over code and docs (exceptions: 015, migrate module, its tests
   and fixtures); `.aipex` literal and `.aipe/*-policy` over code only (decision 7). Comment lines are not literals.
2. **Budget.** `scripts/lib/context-budget.mjs` (`MAX_CTX = 1200`, `fitContext`), used by `role.mjs context`.
   `tests/budget.test.mjs` (node: only): descriptions <= 300 (JS string length), skill bodies <= 120 lines,
   `method/*.md` uncapped, rendered `AGENTS.md` and `GEMINI.md` blocks <= 40 lines, context <= 1,200 in a
   workspace and `{}` outside, worst case with maximum-length ids and names plus a dead superior (both
   languages), `ceil(chars/4)`; +1 char / +1 line mutations name path, actual, limit, excess.
   The 018/019/023 notice lines do not exist yet; their slices add them to the worst-case fixture.
3. **Migration** `scripts/migrate.mjs`: lock (exit 9 when live, stale lock with a dead pid is taken over),
   plan by hash, backup of in-place changes, journal entry before each write, `layout.json` last, report,
   en/pt summary. Map of 015 §4.2 (copy; config key-merge with user-only keys sent to `~/.aipex/config.json`;
   policy refused when it carries account/command/secret keys; ledger dedupe by line hash; `limits.json`
   marked stale; anything else `UNMAPPED`). Flags `--dry-run`, `--layer`, `--rollback <id>`,
   `--remove-legacy --yes` (exit 5 without `--yes`; refuses with conflicts, `UNMAPPED` or changed sources).
   Layout above 1: `SCHEMA_NEWER`, no writes, exit 3. `requireLayout1` (exit 8) exported for slice 1+.
   Static fixtures in `tests/fixtures/paths/` (`phase1-ws` committed, not generated: the installer changes in
   step 4). Test `tests/migrate-layout.test.mjs`: P3-P7, P8 (roster, pair-guard, context unchanged), P9 helper.
4. **Installer.** `migrate` dispatch; after `applyConfig`: `workspace.json` when absent, layout step for the
   workspace (only with `.aipe/`) and always for the user tree, `.aipex/.gitignore` managed block,
   `.aipex/manifest.json` and runtime `manifest.json` (sha256). Runtime copy writes only changed files and a
   manifest is rewritten only when content other than `installedAt` changed (second run: no mtime change).
   `--uninstall` removes the runtime files listed in its manifest and logs the kept `config.json`;
   `--purge` (only with `--uninstall`) removes `created` manifest entries inside the workspace whose hash
   matches, then the manifest, then directories left empty; never `journal.jsonl`, `accounts.json` or
   unlisted paths. `--dry-run` writes nothing (asserted by a tree snapshot of workspace and HOME).
5. **Docs** where behavior changed: README (+ pt-BR), AGENTS.md, llms.txt: `aipex migrate`, `--purge`, budget.
6. **Node 18 and 24**: `npm test` and both `bin/` shims, through `agentop run --rm`. If Node 18 is absent,
   record `blocked`, never a silent skip.

## Safety rules for every test

`HOME`, `AIPEX_HOME`, `GIT_CONFIG_GLOBAL` and the workspace live in temp dirs made by the test; no test
reaches the real home or global git hooks. `--purge` acts on manifest entries only, never a directory walk.

## Phase 1 regressions watched

Plain folder never gets `.aipex/` (008); user `config.json` and custom `pairs` survive upgrade and plain
uninstall (006, 008); `.aipe/` byte-identical (005, 009); SessionStart stays valid JSON and `{}` outside a
workspace, `inherit` exit 4 (004, 007); no Node >= 20 API.

## Interpretations noted for the leader

- P8 "only `layout.json` and `.gitignore` added": the migration journal line (`journal.jsonl`) and the
  ignored `.migrate/<id>/` report are also written, as 015 §4.3 requires; the test excludes those two.
- `workspace.json` is created by the installer only (015 §5); 012 §7.1 also names `aipex migrate`, but a
  phase-1 upgrade by migrate adds only `layout.json` and `.gitignore` (P8), so migrate does not create it.
- `specs/022` line 38 named the legacy folder in prose; reworded so the static scan (015 §4.5) passes.

## Out of scope (later slices)

012 config library and `aipex config`, `doctor` (incl. `LEGACY_PATH_PRESENT`, `--budget`), `aipex adjust`,
`inherit` changes, adapters, `limits`, router, `sync-upstream`, runtime GC of old versions, marketplace icon.
