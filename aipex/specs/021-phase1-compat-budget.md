# Spec 021: Phase 1 compatibility and budget

Status: implemented; audited 2026-12-02, see [STATUS-AUDIT](STATUS-AUDIT.md). Scope: close the Phase 1 residual findings (I9, M4, M14), enforce the [Spec 014](014-token-budget.md) token budget in tests and code, and resolve three code-to-spec divergences before Phase 2. Project state paths follow Spec 015 (`.aipex/` in workspaces, `~/.aipex/` for user state; `.aipe/` is read-only).

## Index

1. [Problem](#1-problem)
2. [Principles](#2-principles)
3. [Contract](#3-contract)
4. [Limits](#4-limits)
5. [Acceptance criteria](#5-acceptance-criteria)
6. [Test plan](#6-test-plan)
7. [Open questions](#7-open-questions)
8. [Changes required elsewhere](#changes-required-elsewhere)

## 1. Problem

Phase 1 passed its 73-test suite, yet six concrete gaps remain before Phase 2 can build on it safely:

1. **I9 (Node 18 unverified):** `package.json:9,15` declares `"engines": { "node": ">=18" }`, and `aipex/bin/aipex-role:1-2` and `aipex/bin/aipex-resolve:1-2` use dynamic `import()`, but Phase 1 QA only ran on Node >= 20.10.
2. **M4 (`--uninstall` leaves `.aipex/config.json`):** `aipex/install.mjs:185-195` returns early when `opts.uninstall` is true, leaving `.aipex/config.json` behind without documenting whether that is intentional.
3. **M14 (missing marketplace icon):** `.claude-plugin/marketplace.json:5-11` has no `icon` field. The marketplace then shows a generic icon next to the plugin; nothing technical requires one. It is finishing work, not a release gate (owner decision 2026-11-24).
4. **Missing budget test:** `specs/014-token-budget.md:72-74,103-108` promises `aipex/tests/budget.test.mjs` wired into `npm test`, but `aipex/tests/` has no budget test yet.
5. **Context cap mismatch:** `aipex/scripts/role.mjs:12,238-239` truncates `additionalContext` silently at `MAX_CTX = 10000`, whereas `specs/014-token-budget.md:78,92` sets a 1,200-character ceiling and forbids silent truncation.
6. **Installer has no manifest and repo has single `AGENTS.md`:** `aipex/install.mjs:85-115,172-183,247-251` tracks nothing it writes (`specs/008-installer.md:63`), and the repository root has `AGENTS.md:1-31` with no `CLAUDE.md` sibling (`specs/006-pair-guard.md:23-25,47`).

## 2. Principles

1. **Enforce budgets with failing tests:** Every cap in `specs/014-token-budget.md:90-98` must be backed by `aipex/tests/budget.test.mjs` using only `node:` built-ins.
2. **Never silently truncate injected rules:** If `additionalContext` exceeds 1,200 characters, fail or report over-budget clearly rather than slicing mid-rule at 10,000 characters.
3. **Record what the installer owns:** Uninstall and `doctor` must rely on a written manifest of touched paths and marker blocks, not guesswork.
4. **Keep single-file repos valid:** Do not force a duplicate `CLAUDE.md` when a repo intentionally maintains only `AGENTS.md`.

## 3. Contract

### 3.1 Node 18 compatibility (I9)

`package.json:9` keeps `>=18` only if the full `npm test` suite and both `aipex/bin/aipex-role:1-2` and `aipex/bin/aipex-resolve:1-2` pass on Node 18 LTS in CI or an isolated container. Any Node >= 20 API (such as `import.meta.dirname` or `fs.glob`) is forbidden unless `engines.node` is bumped by an explicit decision.

### 3.2 Budget enforcement (`aipex/tests/budget.test.mjs` and `aipex/scripts/role.mjs`)

1. Add `aipex/tests/budget.test.mjs` using only `node:` modules so `npm test` (`package.json:15`) enforces every limit in `specs/014-token-budget.md:90-98`:
   - `aipex/skills/*/SKILL.md` and `aipex/agents/*.md` front-matter `description` <= 300 Unicode characters.
   - `aipex/skills/*/SKILL.md` body <= 120 lines (`aipex/method/*.md` remains uncapped).
   - Rendered `aipex/templates/AGENTS.fragment.md` (`aipex/install.mjs:79-82`) <= 40 lines.
   - `aipex/scripts/role.mjs context` `additionalContext` <= 1,200 characters inside a workspace and `0` characters (`{}`) outside a workspace.
   - Worst case: a workspace fixture where every one-line notice is present at once (the incomplete-handoff line of Spec 018 §3.8 and the `ROLE_MISMATCH` line of Spec 019 §3.2), on top of the base context and a full set of adjustments (Spec 013); and, as its own fixture, a Cortex session (the line of Spec 023 §3.9, which never meets the coordinator notices) with a full set of adjustments. The payload stays <= 1,200 characters, or the explicit over-budget result of Spec 014 §4.2 fires; it is never cut silently.
2. Update `aipex/scripts/role.mjs:12,238-239` so `MAX_CTX` is `1200` (matching `specs/014-token-budget.md:78,92`) and an over-budget payload never drops a rule silently: it emits the over-budget result of Spec 014 §4.2 (valid JSON, one explicit line in place of the adjustments, diagnostic on stderr, exit 0).

### 3.3 Installer manifest and uninstall behaviour (M4 + manifest gap)

1. On non-dry-run install (`aipex/install.mjs:247-251`), write `.aipex/manifest.json` (workspace, schema `aipex/manifest/1` of Spec 012 §7.1) and `~/.aipex/runtime/<version>/manifest.json` (user runtime), at the paths of Spec 015 §3, listing:
   - `version`, `installedAt`, `harnesses`, and `files` touched (path + kind: `block` | `created` | `runtime` + sha256 of what was written).
2. On `--uninstall` (`aipex/install.mjs:104-110,165-171,185-195`):
   - Remove owned marker blocks (`<!-- aipex:begin -->` / `# aipex:begin`) and delete files that become empty.
   - Preserve `.aipex/config.json` by default so user-customized `pairs` survive; `--purge` removes the manifest and every listed file whose hash still matches, including an unmodified `.aipex/config.json`; an edited one is kept and reported (Spec 015 §5; decided by consolidator; owner may override).
   - Report preserved files explicitly in the uninstall log.

### 3.4 Marketplace icon (M14) and single `AGENTS.md` pair

1. The `icon` entry in `.claude-plugin/marketplace.json:5-11` is finishing work, not a release gate (owner decision 2026-11-24). Without it the marketplace shows a generic icon; no install, validation or release step depends on it. AIPEx has no icon yet; one is to be created and added when ready.
2. `AGENTS.md:1-31` without a sibling `CLAUDE.md` is valid: `specs/006-pair-guard.md:23-24,47` already skips pairs with fewer than two existing members. Keep `AGENTS.md` as the single root file unless Claude-specific repo rules diverge.

## 4. Limits

| Item | Limit / Rule | Source |
|---|---|---|
| Supported Node runtime | `>=18` (verified on Node 18 LTS) | `package.json:9` |
| `SessionStart` `additionalContext` | 1,200 characters max; no silent slice | `specs/014-token-budget.md:78,92` |
| Skill / agent `description` | 300 characters max | `specs/014-token-budget.md:93` |
| Skill body | 120 lines max (`aipex/method/` uncapped) | `specs/014-token-budget.md:94,99` |
| Managed Markdown block | 40 lines max | `specs/014-token-budget.md:95` |
| Uninstall default | Preserve `.aipex/config.json`; `--purge` removes it only if unmodified | `aipex/install.mjs:185-195`, Spec 015 §5 |

## 5. Acceptance criteria

- A1. `npm test` runs `aipex/tests/budget.test.mjs` on both Node 18 LTS and current Node with 0 failures.
- A2. `aipex/bin/aipex-role` and `aipex/bin/aipex-resolve` execute cleanly on Node 18 LTS.
- A3. `aipex/scripts/role.mjs context` enforces the 1,200-character ceiling without silent truncation at 10,000 characters.
- A4. `aipex/install.mjs` writes `.aipex/manifest.json` on install; `--uninstall` preserves `.aipex/config.json` and logs it, while `--uninstall --purge` removes the manifest and an unmodified `config.json`, and keeps an edited one.
- A5. The release checklist lists the marketplace `icon` as a finishing item; a release without it is not blocked (owner decision 2026-11-24).
- A6. Repository root `AGENTS.md` without `CLAUDE.md` passes pre-commit pair-guard checks as documented.

## 6. Test plan

| Layer | Proof |
|---|---|
| Node 18 matrix | Run `npm test` and `aipex/bin/*` smoke invocations inside a Node 18 LTS container/environment. |
| Budget unit/fixture | `aipex/tests/budget.test.mjs` checks all `aipex/skills/*/SKILL.md`, `aipex/agents/*.md`, `aipex/templates/AGENTS.fragment.md`, and `role.mjs context` (workspace + plain folder) and asserts diagnostic output on synthetic +1 char/+1 line overflows; also the worst-case `SessionStart` fixture (all one-line notices of 018 and 019 at once, under the 1,200-character cap). |
| Installer E2E | Install in a temp workspace, assert `.aipex/manifest.json` exists and lists touched paths with hashes; run `--uninstall` (assert `config.json` preserved and logged); run `--uninstall --purge` (assert manifest and unmodified `config.json` removed, edited `config.json` kept). |
| Pair guard | Commit `AGENTS.md` alone in a repo with no `CLAUDE.md` and assert exit 0. |

## 7. Open questions

1. **Node 18 support:** Keep `>=18` or bump to `>=20`? **Decision:** keep `>=18` and verify with a real Node 18 LTS run in the Phase 2 verification matrix (`specs/022-verification-release.md`); bump only if a concrete Node 18 incompatibility is found. *(decided by author; owner may override)*
2. **`.aipex/config.json` on `--uninstall`:** Remove or preserve? **Decision:** preserve by default to protect user `pairs` config, and add `--purge` for full cleanup. *(decided by author; owner may override)*
3. **Marketplace `icon`:** Block Phase 2 or gate release? **Decision:** neither. The icon only replaces the generic one the marketplace shows; it is finishing work and gates nothing. *(owner decision 2026-11-24)*
4. **Root `AGENTS.md` without `CLAUDE.md`:** Add a stub `CLAUDE.md` or keep single file? **Decision:** keep `AGENTS.md` alone; `pair-core` already handles single-file repos cleanly. *(decided by author; owner may override)*

## Changes required elsewhere

Consolidated on 2026-11-24: document rows below are applied; code rows are tracked in [PHASE2-CODE-CHANGES.md](PHASE2-CODE-CHANGES.md), which also lists the conflicts decided by the consolidator.

| File & line | Proposed change |
|---|---|
| `aipex/scripts/role.mjs:12,238-239` | Change `MAX_CTX` from `10000` to `1200` and replace silent `.slice(0, MAX_CTX)` with an explicit over-budget error/diagnostic per Spec 014. |
| `specs/007-plugin-and-hooks.md:44,58` | Update note once `aipex/scripts/role.mjs:12` is aligned to `1200`. |
| `aipex/install.mjs:185-195,215-251` | Add manifest writing (`.aipex/manifest.json` and runtime manifest) and `--purge` flag handling for `.aipex/config.json`. |
| `specs/008-installer.md:22-24,41-44,63` | Document `--purge`, default `config.json` preservation on `--uninstall`, and the install manifest. |
| `.claude-plugin/marketplace.json:5-11` | Add `icon` and its asset once AIPEx has one (to be created); finishing work, not a release gate (owner decision 2026-11-24). |
| `specs/README.md:22` | Add row for `021-phase1-compat-budget.md` (`draft`). |

*Left out (ponytail):* old runtime version garbage collection (`specs/008-installer.md:64`) and `doctor --budget` implementation (`specs/014-token-budget.md:84-86`), which belong to Phase 2 slices.
