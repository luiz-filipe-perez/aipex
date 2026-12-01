# AIPEx (AIPE eXtended), a fork of AIPe

This repository is [AIPe](https://github.com/blpsoares/aipe) (by Bryan, MIT) plus **AIPEx**, which adds a model router, usage limits, spend tracking, Cortex, leadership handoff, learning from outcomes and marketplace packaging.

- The AIPe tree is at the root, as upstream. See [UPSTREAM.md](../UPSTREAM.md) for the synced version and the few edits made.
- Everything AIPEx adds is in [`aipex/`](../aipex/). Start at [`aipex/README.md`](../aipex/README.md).
- AIPEx also runs on its own, without AIPe. When AIPe is present, AIPEx reads its `.aipe/` folder and never writes to it.

Authorship is shared and MIT licensed: see [NOTICE](../NOTICE) and [LICENSE](../LICENSE).
