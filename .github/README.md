# AIPEx (AIPE eXtended)

[![aipex-ci](https://github.com/luiz-filipe-perez/aipex/actions/workflows/aipex-ci.yml/badge.svg)](https://github.com/luiz-filipe-perez/aipex/actions/workflows/aipex-ci.yml)
[![Release](https://img.shields.io/github/v/release/luiz-filipe-perez/aipex?filter=aipex-v*)](https://github.com/luiz-filipe-perez/aipex/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](../aipex/LICENSE)

AIPEx teaches your coding assistants (Claude Code, Codex, Gemini CLI) to work as a team: roles (manager, leader,
worker), the right model for each task, usage limits and spend you can see, leadership handoff, and checks sized
to the risk. It writes only files you can see, and uninstalls cleanly.

Português: [aipex/README.pt-BR.md](../aipex/README.pt-BR.md) · Español: [primeros pasos](../aipex/docs/PRIMEROS-PASOS.md)

## Install

Needs Node 18+ and git. Claude Code (plugin):

```
claude plugin marketplace add luiz-filipe-perez/aipex
claude plugin install aipex@aipex --scope user
```

Any assistant (Codex, Gemini CLI, Claude Code), newest stable release:

```
git clone https://github.com/luiz-filipe-perez/aipex && cd aipex
node aipex/install.mjs --ref latest --workspace /path/to/your/project --harness codex
```

Then follow the 10-minute guide: [English](../aipex/docs/GETTING-STARTED.md) ·
[Português](../aipex/docs/GUIA-INICIO.md) · [Español](../aipex/docs/PRIMEROS-PASOS.md).
Full reference: [`aipex/README.md`](../aipex/README.md).

## Trying it out? Tell us what broke

AIPEx 1.0 is the first stable release, and it is open for testers. If something is confusing or does not work as
the guide says, [open an issue](https://github.com/luiz-filipe-perez/aipex/issues/new)
starting the title with `[aipex]`, with the command you ran, what it printed, `aipex --version`, your OS and
assistant. Never paste keys or private paths. `aipex report draft` can prepare that report for you; it never sends
anything by itself.

## How this repository is laid out

This repository is a fork of [AIPe](https://github.com/blpsoares/aipe) (by Bryan, MIT).

- Everything AIPEx adds is in [`aipex/`](../aipex/). The `README.md` at the root is AIPe's own, kept unchanged.
- AIPe's tree stays at the root as upstream; [UPSTREAM.md](../UPSTREAM.md) records the synced version and the few edits.
- AIPEx also runs on its own, without AIPe. When AIPe is present, AIPEx reads its `.aipe/` folder and never writes to it.

Authorship is shared and MIT licensed: see [NOTICE](../NOTICE) and [LICENSE](../LICENSE).
