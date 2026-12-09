# UPSTREAM

This repository is a fork of [blpsoares/aipe](https://github.com/blpsoares/aipe) (AIPe, MIT). The AIPe tree is kept at the root, unchanged. AIPEx lives in [`aipex/`](aipex/) (spec 029).

| | |
|---|---|
| Last synced AIPe tag | v1.19.0 |
| Last synced AIPe commit | `ba0c7f4` (upstream `main`, 2026-11-30) |
| Compatibility | AIPEx 0.1.0 tested against AIPe 1.19.0 (`aipex/` suite passes; contract check: `aipex/scripts/contract-check.mjs`, run by `npm test`) |
| Sync rule | merge upstream **tags** only, never rebase (029 §5) |

## Edits to upstream files (029 §3.3)

| File | Change | Why |
|---|---|---|
| `.github/workflows/release.yml` | both jobs gated by `github.repository == 'blpsoares/aipe'` | the fork must never publish releases or binaries under AIPe's identity |
| `.github/dependabot.yml` | `open-pull-requests-limit: 0` | no bot PRs on the fork |
| `.claude-plugin/marketplace.json` | new file at the root (a new file, not a change to an upstream one), `name: "aipex"`, one plugin `aipex` with `source: "./aipex"`; `.claude-plugin/plugin.json` (`aipe`) is untouched | `claude plugin marketplace add luiz-filipe-perez/aipex` needs the marketplace at the repository root (029 §3.3 item 3, §12 item 1) |
| `bunfig.toml` | `[test] pathIgnorePatterns = ["aipex/**"]` | `bun test` must not run AIPEx's Node test files; AIPEx's suite runs from `aipex-ci.yml` |

## Temporary patches carried

None.
