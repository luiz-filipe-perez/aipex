# PARITY-F2 (round 2)

Scope: the shared native-adapter ownership layer only. No Codex or Gemini hook, agent, skill, trust store or global Git hook is enabled; `preToolHook` and `sessionStart` stay false for both.

Round 1 (commit 7b77635) was rejected by QA: 4 blockers, 7 "should" items, and a suite that was not green. What changed:

- B1/B4: every write, rename and removal goes through `scripts/lib/safe-fs.mjs` with the workspace as the only root. `..`, absolute paths, `.git` and any symlink component (file or parent folder) are refused before anything is written. No raw filesystem write is left in the layer, and the `.aipex` literal is gone from the registry data (ownership is now `{mode: file|item}`).
- B3/D3/D4: ownership is a whole `aipex-*` file, or one item of a JSON array (`hooks.<Event>[]`). A shared JSON file is touched only when it round-trips byte for byte with its own indent, line endings and final newline; otherwise the install refuses with a manual step in en/pt/es. Uninstall returns the exact bytes and deletes only what AIPEx created (item, file, folders). An ownership manifest in the workspace state folder keeps what was created and the hash installed; a file or item edited since install is kept and the removal is refused.
- D1/D2/D5: there is no TOML inside a user file any more, so the ambiguous-table and marker-prefix cases are gone; Codex agent `.toml` and Gemini agent `.md` and `SKILL.md` are whole files.
- D6: `install.mjs` turns a refusal into an `InstallError` with the file name in the chosen language, no stack trace.
- B2: this report carries no absolute path, user name or private term.

Tests (all run in a throwaway HOME):

- `tests/adapter-files.test.mjs`: byte-exact install, install again and uninstall for 2 and 4 spaces, tabs, CRLF, no final newline, an existing hook list and an empty file; refusal (no byte written) for numbers beyond the safe range, unicode escapes, `1.0`, one-line arrays, compact documents, mixed line endings, duplicate keys and a byte order mark; a file AIPEx creates is deleted with its folders; a user key named like ours, other events and other items survive; user-edited items and files are kept; symlinked parent folder, symlinked file, `..`, absolute, `.git` and outside paths; an outside `core.hooksPath` and the Git config untouched; dry run byte-clean; manifest content; file mode kept.
- `tests/harness-contract.test.mjs`: a real install, a second install and an uninstall in a temporary HOME for Claude, Codex and Gemini, with the native layer on the registry paths; the exact user bytes come back. A malformed instruction file stops install and uninstall with one line in en, pt and es and writes nothing.
- Mutation control: rendering the JSON with a fixed 2-space indent instead of the file's own made 4 tests fail (4 spaces, tabs, layout bytes, and the three-harness bytes test). It was reverted.

Result: see the runner summaries in the final handback (Node 24 and Node 18, 0 fail, 0 skip).

Verdict: ready for leader review; the Markdown fallback is unchanged and nothing native is switched on before F3/F4.
