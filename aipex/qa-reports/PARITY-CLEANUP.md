# Parity cleanup (PODE items accumulated in PARITY-F3)

1. **Uninstall sentence on an install.** `removeOwnedFile` now says "uninstall" only when the caller passes `uninstall`
   (`applyNativeRoles` does on the uninstall path). A stale role file edited by hand and met while an install refreshes
   no longer reads "The uninstall stopped here" (en, pt, es). Tests in `tests/parity-cleanup.test.mjs`.
2. **Empty folders after a late crash.** When the last entry leaves, the folders AIPEx created (other than the one holding the
   manifest and lock) are now removed BEFORE the manifest, so a crash right after the manifest is gone leaves nothing to
   find by hand (`.agents/`, `.agents/skills/`, `.gemini/`, `.gemini/agents/`). The state folder itself still goes last.
   Test: a child process killed right after the manifest is deleted, for gemini and codex.
3. **Flaky tests.** Neither failed in 10 isolated runs on Node 18 (10/10 before, 10/10 after), so the cause was load:
   - `spend-week` B1 (1003 ms against a 1000 ms limit): now the best of up to 3 runs; a per-line formatter (mutation) still fails at ~2.6 s.
   - Cortex A2: every `open` ran a Node child as the live-sessions stub under a 5 s limit; a slow start became "live sessions
     unknown". The fixture now uses `cat` (Node stays on Windows).

Mutations shown: restoring the fixed "uninstall" word fails the install-sentence test; skipping the early folder removal fails the crash test.

## Round 2 (QA: 1 MUST)

4. **Early folder removal is best effort.** `dropDirs(ws, early)` in `saveManifest` ran without a guard, so a registered folder
   turned into a symlink out of the workspace made the last uninstall exit 1 (`OUTSIDE_ROOTS`) and keep the record. It is now
   wrapped in try/catch (as the old `finally` was): the link is never followed and nothing outside the workspace is touched.
   Test: install codex+gemini, user file in `.gemini`, uninstall gemini, swap `.gemini` for a symlink out, uninstall codex.
   Mutation shown: without the try/catch the test fails with `OUTSIDE_ROOTS`.

Left as is (PODE, recorded only):
- A crash between the lock unlink and the guard removal leaves `.aipex/native-ownership.lock.break-<id>` (already so in safe-fs).
- The B1 test with a per-line formatter still fails: good, it catches the regression.

After the rebase onto F4 part 2 (hooks now call `removeJsonItem`), the hook uninstall passes `uninstall: true`, so its
"edited" refusal keeps the uninstall sentence ("nothing was removed"); `native-hooks-install.test.mjs` caught it.
