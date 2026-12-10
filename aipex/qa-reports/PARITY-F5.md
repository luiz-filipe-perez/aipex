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
