# PARITY-F4 (part 1: scripts and templates)

Scope: the native hook scripts, their install items and tests. Not in this part: wiring in `install.mjs`, `harness-adapters.mjs` or `role.mjs`, and `preToolHook` / `sessionStart` stay false for Codex and Gemini (part 2, after F3).

What was added:

- `scripts/codex-hook.mjs`, `scripts/gemini-hook.mjs` over `scripts/lib/native-hook-core.mjs`. Role context = `role.mjs context --stdin` output; model guard = `decide` of `guard.mjs`. The only change to an existing file is in `guard.mjs`: `main` now calls an exported `decide` with the same body, so the Claude hook behaves the same (`tests/guard.test.mjs` unchanged and green).
- `templates/codex-hooks.json`, `templates/gemini-settings.fragment.json`: two items each (SessionStart role context, shell-tool model guard) with stable ids, for `installJsonItem`.
- `tests/native-hooks.test.mjs` with event inputs hand-written from the F1 schema (not recorded from a real CLI) in `tests/fixtures/harness/{codex,gemini}/*.input.json`.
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

## Round 2 (QA fixes)

- Gemini `SessionStart` item has no matcher now: Gemini compares a lifecycle trigger string exactly, so `startup|resume|clear` would never match. A test fails if that item gets a `|` matcher (mutation: put the old matcher back, 1 test fails, reverted).
- Codex `SessionStart` matcher gained `fork` (the F1 schema lists it).
- The input fixtures are hand-written from the F1 schema, which proves the shape only. Text in the test, this report and the core comment now says so. **A real fired hook (an input recorded from a real CLI) is a mandatory proof before part 2 turns `preToolHook` on.**
- A shell tool that arrives without a command string now allows with `{}` and one stderr line (`shell tool without a command string, not checked`), instead of staying silent.
- The role subprocess timeout went from 8 s to 5 s (the template gives the hook 10 s).
- Part 2 note (not done here): the QA observation about the `aipex` mark on the Codex item belongs to part 2 (ownership and naming at install).
- Full suite (`nice -n 15 taskset -c 0-2 agentop run --rm -- npm test`): Node 24: tests 1415, pass 1415, fail 0, cancelled 0, skipped 0. Node 18.20.8: tests 1415, pass 1415, fail 0, cancelled 0, skipped 0. No time-dependent test failed.

# PARITY-F4 part 2 (install, trust, diagnostics)

Scope: `--harness codex` and `--harness gemini` write the template hook items through the F2 layer (`scripts/lib/native-hooks.mjs`, called from `install.mjs` in the same dry-then-write pass as the F3 role files); doctor and status report them.

Decisions:

- Ownership is the stable id in the manifest. `adapter-files.mjs` no longer requires the word `aipex` inside an item (the Codex item has none with a runtime path that has none). Its one F2 test that expected that refusal now expects only an empty item to be refused. An edited item is still recognised by the script word, so uninstall says "nothing was removed".
- The command uses the shell runtime path (`${AIPEX_HOME:-$HOME/.aipex}/runtime/<version>`), not `~`, which does not expand inside double quotes (a test runs the path through `sh`).
- Trust is never turned on: the install prints `trustNotice` (en/pt/es). Doctor/status read the harness's own trust file (read-only) for the folder; Codex still wants a per-hook review.
- Real firing. Gemini 0.65.0: a SessionStart hook fired in a throwaway HOME and trusted folder, no login and no network (closed proxy, placeholder key that is not a credential); input recorded in `tests/fixtures/harness/gemini/session-start.recorded.json`, probe `probe-fire.sh`, proof `hooks.fire.sessionStart` (`evidence: live`). So Gemini `sessionStart` is **true** (the flag now follows the proof; the gate test refuses a true flag without the record). **Not recorded:** Gemini BeforeTool and Codex PreToolUse/SessionStart: they fire only inside a model turn of a logged-in session, and Codex also needs the hook hash trusted; no way without a credential. `preToolHook` stays false for both. The guard hook is installed anyway (fails open); doctor says "installed, not proven live".
- Small items from part 1: Gemini matcher test accepts only absent or `*`; the role-subprocess timeout prints `{}` plus a stderr line.
- First attempt at the Gemini firing used a placeholder key without the closed proxy, so one request to the Gemini API with an invalid key was made; the committed probe cannot reach the network.

Tests (`tests/native-hooks-install.test.mjs`, through `run` of the real `install.mjs`): install, reinstall (same bytes), uninstall (bytes back, created file and folder gone), user item and other keys beside ours, collision on either item (nothing written, sentence true), symlinked `.codex`/`.gemini` (refused with no write through it; no record: untouched; record then link: refused), both harnesses together and separately, plain folder, dry run, runtime without "aipex" in the path, edited item refused on uninstall, status and doctor lines.

Mutation: requiring `aipex` in the item text again (the old rule) failed the stable-id test; reverted.

Full suite (`nice -n 15 taskset -c 0-2 agentop run --rm -- npm test`): Node 24: tests 1453, pass 1453, fail 0, cancelled 0, skipped 0. Node 18.20.8: tests 1453, pass 1453, fail 0, cancelled 0, skipped 0. A first Node 24 run had one failure (`role-render` expected no `.codex` folder at all; now it expects no `.codex/agents`), fixed and rerun green. No time-dependent test failed.

## Part 2, round 2 (QA: 1 MUST, PODE 1 to 4)

- DEVE 1: the trust readers return `unknown` for everything that is not ENOENT (EACCES, a folder, a FIFO); only a missing file is "not trusted". Tests: folder, FIFO and EACCES (skipped as a case only when running as root), for Gemini and Codex.
- P1: the "written" line prints only when something was written (`changed`); a no-change reinstall says "native hooks already in place" (en/pt/es). Test asserts both.
- P2: test `codex,gemini` with a collision only on gemini: nothing written for either. Mutation: `dry: opts.dry || check` -> `dry: opts.dry` (install.mjs, applyNative) makes that test and the install test fail; reverted.
- P3: the trust file is checked with `lstat` before it is read, so a FIFO gives `unknown` instead of hanging the doctor.
- P4: Gemini 0.65.0 trusts every folder when `security.folderTrust.enabled` is `false`, so the status says `trusted` (not `unknown`); a malformed settings file falls back to the default (on). Test covers true, false and malformed.
- Suite after rebase on F6 (4b009fd): Node 24 and Node 18.20.8 both tests 1483, pass 1483, fail 0, cancelled 0, skipped 0. (One earlier Node 18 run had a timing-only failure in spend-week B1, 1002 ms vs its limit, under load; green on rerun.)
- Known limits (no code): (5) "session start proven live" proves that Gemini fires the entry and sends that stdin, not that it consumes AIPEx's `additionalContext`; (6) if the user deletes our Gemini item but keeps a copy named `aipex-role`, uninstall refuses as "edited" (safe side, rare); (7) a hook removed by hand blocks reinstall and upgrade until uninstall then install, so there is no way to keep the guard off (an opt-out belongs to F5); (8) the `${AIPEX_HOME:-...}` form does not expand in PowerShell, and Gemini can strip `AIPEX_HOME` from the hook env; both fail open.
