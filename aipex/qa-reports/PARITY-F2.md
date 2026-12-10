# PARITY-F2 (round 3)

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

## Round 3

Round 2 (commit fd1c214) closed every r1 item; QA left 2 "should" and 6 "may" items. What changed:

- Atomicity and concurrency: every native install and uninstall takes a lock on the workspace manifest (`acquireLock` from safe-fs) before reading anything and releases it at the end, also on error. The order is: record the INTENT in the manifest (entry `pending` with the hash about to be written, or `removing`), write or remove the file or item, mark the entry `done`. Opening the manifest reconciles an entry a crash left half-done: if the file or item matches the pending hash it becomes `done`; if the previous content is still there it goes back to it; if nothing is there the entry is dropped; if something else is there it is the user's and is never touched. A lock held by a live process makes the call fail with a `busy` refusal (en/pt/es), writing nothing; a lock left by a dead process is broken by safe-fs.
- Stable identity: each JSON item has a logical `id` (for example harness, event and hook name) kept in the manifest next to the hash of what was installed. Installing a newer version under the same id replaces the old item in place when the old one still matches the manifest hash; if the user edited it, the call refuses (`edited`). Uninstall removes by id. Two AIPEx items that share a command no longer collide.
- P1 closed by the id. P2: a `.git` component is refused at any depth (any case). P3: removing the last item of an event AIPEx created also drops the empty array and the event object (only when the manifest says AIPEx created them), also when the user had already deleted the item; reinstalling after a hand removal says the entry was removed (`removed`, en/pt/es). P4: safe-fs failures (EACCES and the like) become an `io` refusal naming the file, in en/pt/es; a failed write reconciles its own intent so nothing half-done stays; a manifest pointing outside the workspace is `malformed`. P5: spec 020 and the contract test now say "whole-file or array-item ownership". P6: a file with more than one hardlink is refused before any write or removal.

Tests (`tests/adapter-files-r3.test.mjs`, throwaway HOME):

- 4 processes (2 hook items in one file, 2 owned files) starting at the same instant, 20 rounds: no item lost, every file in the manifest, every entry `done`, and uninstalling everything leaves an empty workspace.
- A simulated crash after each step (`intent`, `written`, `done`) of file install, file replace, file uninstall, item install (existing and new file), item replace v1 to v2 and item uninstall: the next run is consistent, reinstall and uninstall work, and the original bytes come back. One test kills a real process mid-install and recovers from its stale lock.
- Identity: v1 then v2 gives one item and uninstall returns the original bytes; an edited v1 refuses v2; two items with one command are told apart.
- Path and I/O hardening: nested `.git`, EACCES in en/pt/es, outside manifest, hardlinks, busy lock.
- Mutation controls (shown, then reverted): skipping the lock made the concurrency, busy and dead-process tests fail; disabling the replace-by-id branch made 7 tests fail (v1/v2, edited v1, removed item and the item crash cases).

Left for F3 (not done here): the layer is still not called by the installer for hooks, agents or skills. Known small residue: when two processes race to create the state folder, one empty state folder can remain after the last uninstall.

Result: see the runner summaries in the final handback (Node 24 and Node 18, 0 fail, 0 skip).

Verdict: ready for leader review; the Markdown fallback is unchanged and nothing native is switched on before F3/F4.

## Round 4

Round 3 (commit eb3df73) was approved except one "must". What changed:

- When `edited` applies (hook items). The manifest holds the exact item and its hash. If that exact item is in the array, it is AIPEx's and unchanged. If it is not, AIPEx looks in the same array for an item that is recognisably its own: one that shares a word containing `aipex` with the installed item in any string (the script path inside the hook command, for example `.aipex/hooks/aipex-guard.mjs`) or carries the same `id`, and that no other AIPEx entry accounts for. Found: install (also a newer version), uninstall and reinstall all refuse with `edited` (en/pt/es, naming the file and saying to remove the AIPEx entry by hand), and nothing is written, so no second hook appears and the edited one is never deleted or forgotten. Not found: the entry was removed by hand (`removed`; uninstall just forgets it). Whole files (`aipex-*`) are `edited` when their bytes differ from the manifest hash.
- Not detected: an edit that also removes every AIPEx word from the item (for example the hook now points to a script with no `aipex` in its path) looks like a removal by hand, because nothing ties the new item to AIPEx; it is treated as `removed` and the item is left alone. A user item that merely mentions the same AIPEx script is taken as the edited hook (fail closed).
- A manifest lock path that holds a folder or any non-file is an `io` refusal naming its relative path (en/pt/es) at once, instead of `busy` after the retries.
- Accepted by the leader and left as is: P-r3-1 (an empty state folder can remain in two rare cases) and P-r3-3.

Tests (`tests/adapter-files-r3.test.mjs`): the edited command (install v2, uninstall, reinstall all `edited`, tree unchanged), the removed-by-hand case that must stay `removed`, and the lock folder in all three operations. Mutation control: see the handback.
