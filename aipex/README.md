Português: [README.pt-BR.md](README.pt-BR.md)

# AIPEx (AIPE eXtended)

An add-on for [AIPe](https://github.com/blpsoares/aipe) (AI Product Engineer).
It installs on top of an existing AIPe workspace and survives `aipe upgrade`.

> Status: early version (0.1).

## Ownership

This is a personal open source project by Luiz Filipe Perez, MIT licensed from
its first commit. It is not owned by, nor affiliated with, any employer, even
when used inside an employer's workspace. No client data, company repository
name or internal detail belongs in this repository.

## Languages

English is the base. Docs and messages can be added in other languages
(Portuguese first).

Documentation entry points: [AGENTS.md](AGENTS.md) and [specs/README.md](specs/README.md).

## Install

Requires Node 18 or newer. Works on Linux, macOS and Windows.

**Claude Code** (plugin, user-wide):

```
claude plugin marketplace add luiz-filipe-perez/aipex
claude plugin install aipex@aipex --scope user
```

Use `--scope project` to share it with a team (commit `.claude/settings.json` with
`extraKnownMarketplaces` and `enabledPlugins`).

**Any harness, from a clone** (also adds the method pointer to `AGENTS.md` or `GEMINI.md`
and the pair guard to the repository's `pre-commit` hook):

```
git clone https://github.com/luiz-filipe-perez/aipex
node aipex/install.mjs --workspace /path/to/your/workspace --harness claude,codex,gemini
```

Options: `--dry-run` (write nothing), `--uninstall` (remove only what was added),
`--lang en|pt`, `--scope user|project`, `--workspace <dir>`, `--harness claude,codex,gemini`.
An unknown option stops the installer with exit code 2. Codex and Antigravity read
`AGENTS.md` (`--harness codex`); Gemini CLI reads `GEMINI.md` (`--harness gemini`).
Re-running is safe: managed blocks (`<!-- aipex:begin -->` ... `<!-- aipex:end -->`) are
replaced, never duplicated, and an existing git hook is added to, never overwritten.

### Where things live

- The installer copies `scripts/` and `method/` to `~/.aipex/runtime/<version>/`
  (Windows: `%USERPROFILE%\.aipex\runtime\<version>\`). The git hook and the
  `AGENTS.md` block point there, never at a clone or an npx cache. The hook skips itself
  with a warning if that folder is gone. `AIPEX_HOME` overrides `~/.aipex`.
- The git hook goes only into the repository's own hooks folder. If `core.hooksPath`
  comes from your global or system git config (or points outside the repository), the
  installer does not touch it and prints the one line to add yourself. With husky v9 the
  block goes into `.husky/pre-commit`. If the existing hook has a top-level `exit` or
  `exec`, the block is inserted before it.
- Workspace state is in `<workspace>/.aipex/` (roles, `config.json` with `pairs`). It is
  created only when `.aipe/` already exists. AIPEx reads `.aipe/` (AIPe's folder) and
  never writes there. The full list of files and owners, and the migration from earlier
  layouts, is in `specs/015-state-paths-migration.md`.
- User config is `~/.aipex/config.json` and is never read from a workspace:
  - `liveSessionsCommand`: an argv array, for example `["my-tool", "list-live"]`, printing
    live session ids. It runs without a shell, for `roster` and the session context.
  - `sessionIdEnv`: names of environment variables that hold the session id (empty by default).

### Session id

`aipex-role` needs the id of the session. In order: `--session <id>`, `AIPEX_SESSION_ID`,
the variables named in `sessionIdEnv`, and the `session_id` the Claude Code hook receives.
The session start context prints the id it saw, so a session can pass `--session` itself.

### Environment

| Variable | Effect |
|---|---|
| `AIPEX_LANG` | `en` or `pt` for messages (default: from `LANG`) |
| `AIPEX_SESSION_ID` | session id for `aipex-role` |
| `AIPEX_WORKSPACE` | workspace folder (must contain `.aipe/`) |
| `AIPEX_PAIR_ANY` | `1` or `true` lets a half-staged pair commit anyway |
| `AIPEX_HOME` | replaces `~/.aipex` |

The pair guard only applies to files of a group that exist in the repository, so a
workspace with only `AGENTS.md` commits without an escape.

## With or without Agentistics

AIPEx works on its own and inside Agentistics alike (owner decision 2026-11-24). A few features
belong to Agentistics: they are native in AIPEx but appear only when Agentistics is present, and
without it AIPEx loses them without breaking. Planned for phase 2 (specs 018 and 019):

| Feature | With Agentistics | Without Agentistics |
|---|---|---|
| Leadership handoff | automated sequence (role, task link, group, adopt workers, retire) through the adapter | the handoff document and the method; `aipex-role inherit` only updates role records |
| Nay | assistant parallel to the manager; asks you before each manager she opens | absent |
| Agentistics tip | not shown | one line in terminal output, at most once a week; `aipex hints off` |

## What's inside

| Path | Purpose |
|---|---|
| `.claude-plugin/` | plugin manifest and marketplace entry |
| `hooks/hooks.json` | SessionStart hook that injects the current role context |
| `skills/` | operate-laws, leadership, dispatch, proportional-checks |
| `agents/` | interface-behavior, visual-polish, mirror-and-docs, sweep (the `model:` line of each file is where the model is changed) |
| `scripts/` | role, specialist resolver and pair guard (Node, no dependencies) |
| `bin/` | `aipex-role`, `aipex-resolve` shims on the Bash tool PATH (Node 18+) |
| `method/` | the method documents |
| `install.mjs` | installer for any harness |
