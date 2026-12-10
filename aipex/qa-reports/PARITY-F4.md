# PARITY-F4 (part 1: scripts and templates)

Scope: the native hook scripts, their install items and tests. Not in this part: wiring in `install.mjs`, `harness-adapters.mjs` or `role.mjs`, and `preToolHook` / `sessionStart` stay false for Codex and Gemini (part 2, after F3).

What was added:

- `scripts/codex-hook.mjs`, `scripts/gemini-hook.mjs` over `scripts/lib/native-hook-core.mjs`. Role context = `role.mjs context --stdin` output; model guard = `decide` of `guard.mjs`. The only change to an existing file is in `guard.mjs`: `main` now calls an exported `decide` with the same body, so the Claude hook behaves the same (`tests/guard.test.mjs` unchanged and green).
- `templates/codex-hooks.json`, `templates/gemini-settings.fragment.json`: two items each (SessionStart role context, shell-tool model guard) with stable ids, for `installJsonItem`.
- `tests/native-hooks.test.mjs` with recorded inputs in `tests/fixtures/harness/{codex,gemini}/*.input.json`.
- Spec 046 section "Native hooks" and Spec 032 section 3.8 (channel boundary).

Decisions:

- Command path uses `{{RUNTIME}}` (rendered by the installer in part 2), because the scripts live in the runtime, not in the workspace.
- Invalid input allows with `{}`, exit 0 and one stderr line. Codex exit 2 is not used.
- Only the shell tool is guarded (Codex `Bash`, Gemini `run_shell_command`); subagent dispatch has no proven tool name there. Doctor (F5) should show this limit.
- The trust warning is a function (`trustNotice`) for the installer and doctor; a hook cannot warn about its own non-execution.

Mutation control: making `toolGuard` return `{}` before it reads the guard decision failed 3 tests (Codex deny, Gemini deny, language). Reverted.

Not done: a smoke on the real CLIs (no login-free way to fire a hook there; the F1 probes already prove file, trust and format).

Full suite (`nice -n 15 taskset -c 0-2 agentop run --rm -- npm test`): Node 24.16: tests 1413, pass 1413, fail 0, cancelled 0, skipped 0 (exit 0). Node 18.20.8: tests 1413, pass 1413, fail 0, cancelled 0, skipped 0 (exit 0). The golden list of runtime files (`tests/fixtures/harness-golden.json`) gained the three new scripts.

Verdict: part 1 ready for review.
