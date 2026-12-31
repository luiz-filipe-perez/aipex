# AIPEx: install and first use

Short guide for someone who has never seen AIPEx. About 10 minutes. Português (full, with notes on what broke in testing): [GUIA-INICIO.md](GUIA-INICIO.md). Español: [PRIMEROS-PASOS.md](PRIMEROS-PASOS.md).

**Language:** AIPEx speaks Spanish if your terminal uses `LANG=es_MX.UTF-8` (or any `es...`, or `--lang es`, or `AIPEX_LANG=es`), Brazilian Portuguese with `pt...`, and English otherwise. Commands, flags and error codes are the same in all three.

**What it is:** an add-on that teaches your coding assistants (Claude Code, Codex, Gemini…) to work as a team: roles (manager, leader, worker), model choice per task, and checks sized to the risk. It writes only files you can see and uninstalls cleanly.

## Contents

1. [Requirements](#1-requirements)
2. [Get it](#2-get-it)
3. [Install](#3-install)
4. [Put `aipex` on your PATH](#4-put-aipex-on-your-path)
5. [Prepare your project](#5-prepare-your-project)
6. [Answer `init`](#6-answer-init)
7. [Check it works](#7-check-it-works)
8. [First use](#8-first-use)
9. [Uninstall](#9-uninstall)
10. [Common problems](#10-common-problems)
11. [Tested on](#11-tested-on)

## 1. Requirements

- Tested on Linux. macOS should work but has not been tested. Windows: the test suite passes on Windows; a few features are not available there (see the [1.0.0 notes](../CHANGELOG.md)).
- **Node 18+** and **git** (`node --version`, `git --version`). No dependencies to install.
- For real use, at least one assistant (Claude Code, Codex or Gemini CLI).

## 2. Get it

```bash
git clone https://github.com/luiz-filipe-perez/aipex
cd aipex
```

AIPEx lives in the `aipex/` folder of the clone. The `README.md` at the root of the clone belongs to AIPe; AIPEx starts at [aipex/README.md](../README.md).

## 3. Install

Dry run first (writes nothing), then for real. Pick your assistant with `--harness` (`claude`, `codex`, `gemini`, a comma list, or `auto` for the ones found on this machine):

```bash
node aipex/install.mjs --dry-run --workspace ~/my-project --harness codex
node aipex/install.mjs --workspace ~/my-project --harness codex
```

It adds a block between `<!-- aipex:begin -->` and `<!-- aipex:end -->` to `AGENTS.md` (Codex) or `GEMINI.md` (Gemini) in the project, copies the method to `~/.aipex/runtime/<version>/`, and appends a block to the git `pre-commit` hook (never overwrites it). With `--harness claude` and no `claude` command on the PATH it prints the plugin commands for you to run:

```bash
claude plugin marketplace add luiz-filipe-perez/aipex
claude plugin install aipex@aipex --scope user
```

Re-running is safe. `AIPe workspace not found` is normal: AIPe is optional.

> Without `--workspace` the installer uses the **current folder**. Run it from your project or pass `--workspace`.

### Stable channel: install a release, update, go back

Use a tagged release for daily work (`main` is development). Needs `git`. Newest release, or an exact one with `--ref aipex-v1.0.0`:

```
node aipex/install.mjs --ref latest --workspace ~/my-project --harness codex
```

**Update:** run the same command again; when a newer release exists it is installed. Before writing anything over an existing install, AIPEx copies your state (config, limits, ledger, journal, approvals, hints, learned floors, manifest) to `~/.aipex/backups/<date-time>-from-<version>/` and keeps the three newest. The old runtime is never overwritten: it stays next to the new one. `aipex --version` says which version and release you run.

**Go back:** `node aipex/install.mjs --rollback --workspace ~/my-project --harness codex` (add `--dry-run` to preview). It points the pre-commit guard, the runtime pin and the `aipex` shim at the previous runtime. Your state is left as it is; add `--with-state` to also restore the newest backup (the current state is saved first). With nothing earlier it says so and writes nothing.

**Claude plugin:** the `claude plugin marketplace add owner/repo#<tag>` form fixes the plugin to a tag, and the installer prints it that way when it runs from a release. Run from a checkout, it follows the default branch. Details: [spec 044](../specs/044-safe-updates.md) R13.

## 4. Put `aipex` on your PATH

```bash
npm install -g --prefix ~/.local ./aipex
export PATH="$HOME/.local/bin:$PATH"     # add this line to ~/.bashrc or ~/.zshrc
aipex status
```

This creates `aipex`, `aipex-role` and `aipex-resolve`. Skip it if you like: use `node aipex/install.mjs <command>` instead of `aipex <command>`.

## 5. Prepare your project

```bash
cd ~/my-project
aipex migrate
```

The installer of step 3 already migrates your user folder, so on a fresh clone this answers `Nothing to do: layout 1 already.` (no error). Run it anyway: it is what fixes `Layout: migration pending` in `aipex status` or `LAYOUT_OLD` from `aipex route`.

**Rename `aipe-*` to `aipex-*` (optional).** If your project folder is called `aipe-<name>`, `aipex adopt <folder> --dry-run` lists what renaming it to `aipex-<name>` would touch (worktrees, assistant history, mentions of the old path, running processes) and writes nothing. `aipex adopt <folder>` does it, keeps the old path as a link and writes a record; `aipex adopt --undo <record>` goes back. Close your sessions in that folder first.

## 6. Answer `init`

```bash
aipex init
```

Run it in a real terminal. For each assistant found it asks how that account is paid; nothing is pre-selected, type a number. Answer **every** question (an empty or invalid answer cancels everything with `NO_ANSWER`); "I don't know" is valid. At the end it lists the changes and asks `Save these answers? (y/N)`: type `y`. Change answers later with `aipex init --edit`.

## 7. Check it works

```bash
aipex status    # "Status: ok", or "attention" with the reason
aipex doctor    # "No findings." is ideal
aipex limits    # one line per account
```

Right after `init`, `doctor` lists `LIMITS_STALE` and `CAPACITY_UNKNOWN` as info and exits 0: no usage reading exists yet, which is normal. Give one with `aipex limits set <account> --window 5h --used 45`.

## 8. First use

```bash
aipex route --kind docs --dry-run                       # picks harness, model and effort; writes nothing
aipex config show --effective                           # the configuration in force
```

Kinds for `--kind`: `hard-bug`, `design`, `merge`, `spec-impl`, `polish`, `mechanical`, `docs`, `sweep`, `probe`, `qa`, `review` ([specs/010-router.md](../specs/010-router.md)). The method your assistants follow: [method/README.md](../method/README.md). Everything else: the [README](../README.md).

## 9. Uninstall

```bash
node aipex/install.mjs --uninstall --workspace ~/my-project --harness codex
```

Removes only what was added. Your answers in `~/.aipex/` stay; `--uninstall --purge` removes the files the installer wrote and you did not edit.

## 10. Common problems

| You see | Do |
|---|---|
| `unknown option: ...` | A wrong option prints that command's usage. `aipex --help` lists every command; see also the [README](../README.md). |
| `claude CLI not found` | Install Claude Code, or run the printed commands later. |
| `LAYOUT_OLD` | `aipex migrate` in the project. |
| `NO_TERMINAL` | Run `aipex init` in a terminal. |
| `NO_ANSWER` | A question was left empty or invalid; start over. |
| `NO_CANDIDATE ... HARNESS_UNPROFILED` | No account answered yet; run `aipex init`. |
| `aipex: command not found` | Step 4, or use `node aipex/install.mjs`. |

## 11. Tested on

**Tested on: 2026-12-02, Linux (Ubuntu 24.04 on WSL2), Node v18.20.8 and v24.16.0.** Tested on Linux. macOS should work but has not been tested. Windows: the test suite passes on Windows; a few features are not available there (see the [1.0.0 notes](../CHANGELOG.md)). Every step ran from a fresh clone in a throwaway environment. Not tested for real: `claude plugin marketplace add/install` (needs the account and GitHub; only the dry run was seen). What broke or confused, and the product defects behind it: [ATRITOS.md](ATRITOS.md) (Portuguese).
