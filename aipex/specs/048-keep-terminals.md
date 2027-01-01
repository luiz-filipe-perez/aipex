# Spec 048: keep managed sessions on a terminal

Status: implemented. Amends [019](019-agentistics-adapter.md) §3.2 and [018](018-leadership-handoff.md) §4 (binaries of the adapter).

## 1. Problem

After a machine restart the Agentistics resumes every live conversation under a new id, but without a screen (it speaks to the harness over its protocol). The panel only shows "Open in terminal", so the person sees nothing until they open each one by hand. The repair that works is `agentop session attach <id>`: it creates the tmux session `agentop-<id>` with the same conversation, resumed. A session "has a terminal" when that tmux session exists.

## 2. Command

`aipex agentistics terminals [--fix] [--json] [--background]`

- Scope: live sessions (`status === "running"` in `agentop session ls --json`) whose `cwd` is inside an AIPEx workspace (a folder with `.aipe/`, found by climbing the parents of that session's `cwd`), any harness. Not only the current workspace.
- Without `--fix`: read-only report. With `--json`: one Spec 012 envelope, `command: "agentistics.terminals"`, `data: { fix, sessions[], counts }`; each session is `{ id, label, harness, cwd, terminal, result?, reason?, account? }`.
- With `--fix`: for each session without `agentop-<id>`, `agentop session attach <id>` (no shell, stdin ignored, 30 s timeout), then it checks the tmux session appeared (every tmux question goes to the default socket first, then to Agentistics's own, `tmux -L agentop`, so the answer is the same inside and outside a session). `result` is `attached`, `failed` (with `reason`) or `skipped` (`reason`: `terminal` = it already had one; `recent` = attached less than 10 minutes ago).
- Lock: only one repairer at a time (the common lock of Spec 015 §4.3, file `~/.aipex/state/terminals.lock`). A busy lock gives warning `TERMINALS_BUSY` and exit 0 with nothing attached; the sessions are re-read under the lock.
- Stamp: `~/.aipex/state/terminals.json` records each attempt per id. The same id is not attached again for 10 minutes, so an attach that never creates the tmux name cannot loop. Entries older than a day are dropped.
- Account (Claude only): the right account is the config folder that holds the conversation file `<configdir>/projects/*/<conversationId>.jsonl`; candidates are `$CLAUDE_CONFIG_DIR`, `~/.claude` and `~/.claude-*` (folders only). After the attach, on Linux, the pane process (`tmux display-message -p -t agentop-<id> '#{pane_pid}'`) and its descendants are read in `/proc/<pid>/environ`; the deepest process that sets `CLAUDE_CONFIG_DIR` wins, none means `~/.claude`. Different from the expected folder: warning `TERMINAL_ACCOUNT_MISMATCH` (`session`, `expected`, `actual`), `account: "mismatch"`, nothing more is tried. Not Linux, no `/proc`, conversation not found or pid unreadable: `account: "unknown"`. The code holds no account name or path of any machine, only this rule. `AIPEX_PROC_ROOT` points the reader somewhere else (tests).
- `--background`: the process detaches (own process group, no stdio, `unref`) and exits 0 at once; the child waits `AIPEX_TERMINALS_DELAY_MS` (default 8000) so the Agentistics can finish resuming, then runs `--fix`. The repairer may reattach the very session that started it; that is why it runs apart from the hook process. After the attach the resumed session fires SessionStart again; the repairer finds the tmux session and does nothing.
- Exit codes: 0 done or nothing to do (also absent Agentistics: warning `AGENTISTICS_ABSENT`; tmux missing: `TMUX_ABSENT`); 2 usage; 4 a session failed or an account mismatch was found.
- Text comes in en, pt and es ([043](043-three-languages.md)).

## 3. Hook

`hooks/hooks.json` has a second `SessionStart` entry, matcher `startup|resume`, running `agentistics.mjs terminals --fix --background --from-hook`. `--from-hook` makes the command act only when `AGENTOP_MANAGED_ID` is set and the effective `agentistics.keepTerminals` is not `false` and `agentistics.mode` is not `off`. It never blocks or fails the session start: always exit 0, no output on stdout (it must not add to the session context), no wait.

Config `agentistics.keepTerminals` (boolean, default `true`; layers user and workspace; a workspace may only keep it or set `false`).

Parity: the Codex and Gemini native hooks (Spec 046) already dispatch SessionStart, but one hook heals the sessions of every harness (the repairer lists all live sessions), so the Claude entry is enough. A machine that runs no Claude session can still call the command by hand or from the doctor hint.

## 4. Doctor

`aipex doctor` adds `SESSION_NO_TERMINAL` (warn) when Agentistics is present (`agentistics.mode` is not `off` and `agentop session ls --json` answers) and at least one live session of an AIPEx project has no terminal. Hint: `aipex agentistics terminals --fix`. Read-only: the doctor never attaches. `aipex status` does not show the count (it would start one tmux call per session on every status).

## 5. Binaries (amendment to 019 §3.2 and 018 §4)

The adapter binaries of AIPEx are: `agentop session ls --json` (read-only, 5 s); `tmux has-session` and `tmux display-message` (read-only, 5 s); and, only in `aipex agentistics terminals --fix`, `agentop session attach <id>` (30 s). `role.mjs`, `handoff` and the doctor start only the read-only ones. Ports 47291 and 47292 are untouched and `agentop upgrade` is never run.

## 6. Acceptance

- K1. No session without a terminal: no attach call.
- K2. One session without a terminal: `attach` called once, without a shell, reported `attached`.
- K3. A session outside an AIPEx workspace, or not running, is ignored.
- K4. A failed attach, or one after which no tmux session appears, is `failed` with a reason and does not stop the others.
- K5. A recent stamp gives `skipped`; after 10 minutes the id is tried again.
- K6. A busy lock exits without attaching.
- K7. Conversation in `~/.claude-x`, pane with another `CLAUDE_CONFIG_DIR`: `TERMINAL_ACCOUNT_MISMATCH`; matching or unreadable: no warning.
- K8. `--background` exits 0 at once and the child attaches after the delay.
- K9. The hook does nothing without `AGENTOP_MANAGED_ID` or with `keepTerminals: false`, and prints nothing.
- K10. The doctor shows `SESSION_NO_TERMINAL` and attaches nothing.
- K11. No test calls the real tmux or agentop: fake binaries first on `PATH` (`tests/keep-terminals.test.mjs`).
