# aipe-mod (working name)

An add-on for [AIPe](https://github.com/blpsoares/aipe) (AI Product Engineer).
It installs on top of an existing AIPe workspace and survives `aipe upgrade`.

> Status: skeleton. The name is provisional.

## Ownership

This is a personal open source project by Luiz Filipe Perez, MIT licensed from
its first commit. It is not owned by, nor affiliated with, any employer, even
when used inside an employer's workspace. No client data, company repository
name or internal detail belongs in this repository.

## Languages

English is the base. Docs and messages can be added in other languages
(Portuguese first).

## Install

Requires Node 18 or newer. Works on Linux, macOS and Windows.

**Claude Code** (plugin, user-wide):

```
claude plugin marketplace add luiz-filipe-perez/aipe-mod
claude plugin install aipe-mod@aipe-mod-marketplace --scope user
```

Use `--scope project` to share it with a team (commit `.claude/settings.json` with
`extraKnownMarketplaces` and `enabledPlugins`).

**Any harness, from a clone** (also adds the method pointer to `AGENTS.md` and the
pair guard to `.git/hooks/pre-commit`):

```
git clone https://github.com/luiz-filipe-perez/aipe-mod
node aipe-mod/install.mjs --workspace /path/to/your/workspace --harness claude,codex,gemini
```

Without cloning first: `npx github:luiz-filipe-perez/aipe-mod --workspace . --harness codex`.

Options: `--dry-run` (write nothing), `--uninstall` (remove only what was added),
`--lang en|pt`, `--scope user|project`. Codex and Antigravity read `AGENTS.md`;
Gemini CLI reads `GEMINI.md`. Re-running is safe: managed blocks are replaced, never duplicated,
and an existing git hook is appended to, never overwritten.

If the workspace has no `.aipe/` directory the installer warns and continues.

## What's inside

| Path | Purpose |
|---|---|
| `.claude-plugin/` | plugin manifest and marketplace entry |
| `hooks/hooks.json` | SessionStart hook that injects the current role context |
| `skills/` | operate-laws, leadership, dispatch, proportional-checks |
| `agents/` | interface-behavior, visual-polish, mirror-and-docs, sweep |
| `scripts/` | role, specialist resolver and pair guard (Node, no dependencies) |
| `bin/` | `aipe-mod-role`, `aipe-mod-resolve` shims on the Bash tool PATH |
| `method/` | the method documents |
| `install.mjs` | installer for any harness |
