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
