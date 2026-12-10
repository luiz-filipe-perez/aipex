# PARITY-F5: integration status and doctor

Slice F5 of the harness parity plan (spec 046 "Integration report", spec 024 §3.2.1).

## What changed
- `scripts/lib/integration-check.mjs` (new): the one read-only report per harness (claude, codex, gemini): CLI version (`--version`, short timeout, absent or hanging CLI is `absent` or `unknown`, never a failure), instruction block, native hooks and folder trust, owned agent files with models, skills, MCP and plugin COUNTS, Git hook path, next remedy. `native-hooks.mjs` stays the reader of hooks and trust; nothing is duplicated.
- `scripts/lib/integration-i18n.mjs` (new): en, pt, es lines.
- `doctor --integration [--json]`: exit 0 fine or advisories only; 2 bad flag; 5 something AIPEx installs is partial or malformed.
- `status`: `data.integration` (same object as doctor) and one `Integration:` line per touched harness. Verdict and exit code unchanged.
- Inherited items: a trust file that is a symlink to a regular file now counts (`stat` plus `isFile`; FIFO, folder and dangling link stay `unknown`); the `Doctor:` line lists each id once; spec 046 status line and section 5 updated to the real state.

## Tests
`tests/integration-check.test.mjs` (15): absent, absent with CLI, hanging and failing CLI, version without path, partial, trusted and not trusted, symlinked trust file, malformed (marker alone, hooks file not JSON), complete, claude plugin, no leak (fake MCP with token and credential URL in claude, codex and gemini config, all three languages, human and JSON, doctor and status), `displayPath`, three languages, status equals doctor, read-only and exit 2.

Mutation: adding the raw `.mcp.json` text to the inventory made "no leak" fail (`leaked tok-SECRET-...`); reverted, test green again.

## Suites (0 fail, 0 skip, runner summary)
- Node 24: tests 1498, pass 1498, fail 0, skipped 0.
- Node 18.20.8: tests 1498, pass 1498, fail 0, skipped 0.
- Golden regenerated with `AIPEX_UPDATE_GOLDEN=1` (two new runtime files listed).

## Left out
Roles and skills missing never turn the state to partial (a catalog gap or a plain folder legitimately has none). The CLI version is the only process started.

## Round 2 (after QA)

Rebased on the main branch with no conflict (golden unchanged by this round).

- Next step: the printed command now exists and repairs its case (spec 046 table). A malformed file gets a manual step naming it, in en, pt and es. Decision: after hook items were removed or edited, the installer refuses a plain reinstall, so the step is `aipex --uninstall --harness <h>` then `aipex --harness <h>`.
- Native hooks are read from the hooks file (each AIPEx item by its stable id), not from the manifest alone: deleted file, `{}` and a removed item are `partial`, exit 5. The `Hooks:` line of status follows the same rule.
- The shared `AGENTS.md` block alone no longer makes Codex installed: `--harness cursor`, `copilot` or `kimi` leave Codex `absent`, exit 0.
- Also: one `--version` time limit for doctor and status; redacted version line without control characters; no-workspace inventory reads only the person's settings; flag clashes exit 2; tests for the id dedupe.
- Known limit, documented only: `.claude/settings.local.json` and `~/.claude.json` are not read.

### QA probes after the fix
- Stale probes: deleted and `{}` hooks files of Codex and Gemini give exit 5, `partial`, hooks `missing`.
- Main probe following the printed steps (manual ones included): 52 checks, 47 pass, 5 fail. The 5 are the "unchanged vs main" lines that also failed in the QA round 1 run: exit, `--strict`, verdict and first line are equal; the JSON differs only in timestamps and install origin.
- The same probe unchanged: 42 pass, 10 fail; the extra 5 are cases whose step is now manual or two commands, and the probe reads only a single `cmd` field.
- Slow CLI (2.4 s) agrees in doctor and status; version line has no control characters; cursor and copilot give exit 0.

### Mutations (shown red, then reverted)
- Dropping the id dedupe fails the new status test (`CAPACITY_UNKNOWN` listed twice).
- Exposing the MCP server names in the inventory fails "no leak" (`leaked srv-claude-name`).

### Suites after the rebase (0 fail, 0 skip, runner summary)
- Node 24: tests 1515, pass 1515, fail 0, skipped 0.
- Node 18.20.8: tests 1515, pass 1515, fail 0, skipped 0.

Result: ready for review.

## Round 3 (after QA round 2)

Rebased on the main branch with no conflict (golden unchanged).

- DEVE 1 (uninstall then reinstall erased the `aipex` command): the fix is in the uninstaller, which also cures an old defect (the neighbour harness kept hooks that pointed at a deleted runtime). `aipex --uninstall --harness X` removes only X's. The shim, the runtime (and its pin) and the pre-commit guard stay while another harness here still has an instruction block or recorded entries (`othersInstalled`, read from the files, not from the manifest's harness list, which an uninstall never trims). The last harness out removes everything, as before. A one-line message in en, pt and es says the shared pieces were kept.
- Decision: a lone harness also loses the shim on a plain uninstall, so the printed repair step is `aipex --uninstall --harness <h> --keep-shared`, then `aipex --harness <h>`. `--keep-shared` is new, valid only with `--uninstall` (exit 2 otherwise), and the shim-text caveat in the report is gone. Tests run the two steps through the real shim with `~/.local/bin` on PATH and `sh -c`, for one and for two harnesses, deleted and edited hooks: all reach `complete`.
- DEVE 2: an unreadable `.aipex/native-ownership.json` counts as AIPEx's (`recorded()` no longer swallows the error) and the report is `malformed`, exit 5, step `MANIFEST` naming the file relative to the workspace, for Codex as for Gemini.
- PODE done: the `Hooks:` line needs every item (`every`); a broken shared `AGENTS.md` with nothing of Codex recorded gets a file-only step (no install command, en/pt/es); the version line also redacts `password`, `passwd`, `pwd`, `secret` in `key: value` or `key=value` form (limit: free text such as "the password is x" stays).
- Recorded only: a role file edited by hand together with deleted hooks still makes the printed uninstall refuse (exit 1, nothing lost); `--keep-shared` does not change that.

### QA probes after the fix (`r2-steps`, `r2-extra`, `r2-shim`, `r2-misc`, same sandbox)
- `r2-steps`: 44 checks, 43 pass. The one left is "end before begin, never installed": the step is now file-only on purpose, so after fixing the file the state is `absent`, not `complete`.
- `r2-extra`: 105 checks, 104 pass. The one left is the edited role file plus deleted hooks (above).
- `r2-misc`: 2 of 2. `r2-shim`: shim, runtime and pre-commit guard kept after the first step in both modes; the check still reads red only because the probe expects `claude` complete and no Claude plugin exists in the sandbox (it did in the QA run too).

### Suites after the rebase (0 fail, 0 skip, runner summary)
- Node 24: tests 1559, pass 1559, fail 0, skipped 0.
- Node 18.20.8: tests 1559, pass 1559, fail 0, skipped 0.
(Re-run after the last code commit, see the hand-back.)

## Round 4 (after QA round 3)

Rebased on origin/main db7b0a3 (no conflict; golden regenerated by the repo script only if it changed).

- DEVE 1: `othersInstalled` counts Claude when `aipex@aipex` is enabled in `~/.claude/settings.json` or the workspace's, through `claudePluginEnabled` (same `inventory()` reading as the report, not duplicated). Test (d) in `uninstall-shared.test.mjs`: claude + codex, `aipex --uninstall --harness codex` keeps the shim, runtime, pin and guard; a plugin set to `false` does not count.
- Unstable test: `AIPEX_VERSION_TIMEOUT_MS` (only raises the limit, ignored when lower or invalid, capped at 60000). The 2.4 s test now runs with 8000 and expects ok in doctor and status; a 6 s CLI at the default limit is `unknown` in both. Documented in spec 046.
- PODE 1: forced `--keep-shared` says the flag asked for it (en/pt/es). PODE 2: the Spanish usage message is Spanish. PODE 3: README and README.pt-BR mention uninstall per harness and `--keep-shared`. PODE 4: with an unreadable record and no other sign of a harness, the `MANIFEST` step has no install command.
- Recorded only (already on main, unchanged): PODE 5 (uninstall in one workspace removes the `aipex` shortcut another workspace's pin still needs; the shortcut should follow the `remainingPins` rule) and PODE 6 (with `GEMINI.md` and the ownership record both deleted by hand, Gemini's hook items stay and `--uninstall --harness codex` removes the runtime they point at).

