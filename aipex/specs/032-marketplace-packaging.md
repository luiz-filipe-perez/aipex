# Spec 032: marketplace packaging for Cursor, Copilot and Gemini extensions

Status: (Cursor, Copilot, Kimi: alpha, owner cannot test them, 2026-12-02) partial (`aipex package gemini|cursor|copilot|all` offline builders implemented; live `**verify**` fields in §6 step 1, publishing in §6 step 5, and open questions Q1/Q2/Q4/Q5/Q7 remain pending owner/live check; Copilot agents omit `tools` and Cursor/Copilot instructions use an `<aipex-dir>` placeholder until the **verify** points are recorded; updated 2026-12-02). Scope: how AIPEx is packaged and validated for three harness plugin or extension channels, and which steps are safe to automate and which need the owner's yes. No code in this spec.
Related: [007](007-plugin-and-hooks.md) (Claude manifests today), [008](008-installer.md), [020](020-harness-contract.md) §3.1 matrix, §3.2 degradation, "out of scope" line (this spec lifts it), [031](031-tier2-live-verification.md) (adapter state per harness; a dependency, principle 8), [029](029-fork-of-aipe.md) §3.1, §3.3, §8, §12 (layout in `aipex/`, release by hand, owner constraints), [022](022-verification-release.md), [ROADMAP](ROADMAP.md) §2.

Facts below about each harness's manifest format come from [020](020-harness-contract.md) or from public documentation read at drafting time; every field marked **verify** must be re-checked in step 1 of section 6, because those formats change often. Cursor and Copilot have no adapter record yet (`aipex/scripts/lib/harness-adapters.mjs:11-31`); 031 §1 creates them and treats them as unverified until its live check, which is why this spec depends on 031 (020 itself lists them as Tier 1 targets in §3.1, not as unverified).

## Index

1. [Problem](#1-problem)
2. [Principles](#2-principles)
3. [Contract](#3-contract)
4. [Limits](#4-limits)
5. [Acceptance criteria](#5-acceptance-criteria)
6. [Plan and authorizations](#6-plan-and-authorizations)
7. [Risks](#7-risks)
8. [Open questions](#8-open-questions)
9. [Test plan](#9-test-plan)
10. [Changes required elsewhere](#10-changes-required-elsewhere)

## 1. Problem

AIPEx installs today by `aipex/install.mjs` (Claude plugin, plus Markdown blocks for Codex and Gemini, [008](008-installer.md)) and by the Claude marketplace manifest ([007](007-plugin-and-hooks.md) §2). A person using Cursor, Copilot or the Gemini CLI must clone the repository and run the installer by hand, and 020 left native packaging "out of scope until Tier 1 contract tests pass". For Claude, Codex and Gemini they pass; for Cursor and Copilot there is no adapter yet (031), so the item is on the [ROADMAP](ROADMAP.md) §2 (size M).

After the fork of [029](029-fork-of-aipe.md) the AIPEx tree lives in `aipex/` and the repository root is AIPe's. Every channel below finds its manifest by a path rule (repository root, or a named hidden folder), so the layout matters: a manifest that a channel only reads at the root would sit in AIPe's territory. Packaging must therefore choose a manifest location per channel and obey the "allowed edits to upstream files" list of 029 §3.3.

What each channel can carry is bounded by the harness matrix of 020 §3.1: skills and agents are Markdown with near-identical frontmatter; hooks differ in file name and event names; model and effort fields differ. Nothing here adds a capability a harness lacks; a missing one degrades by the 020 §3.2 rules.

## 2. Principles

1. **One source, generated packages.** Skills, agents and method files in `aipex/` stay the only source. Each channel's package is generated from them by one script and never edited by hand, so channels cannot drift from each other or from Claude's plugin.
2. **Same version everywhere.** One semver (029 §12 item 9: AIPEx's own), read from `aipex/.claude-plugin/plugin.json`. A generated manifest never states a version of its own.
3. **Degrade, never fake.** A channel that cannot express a hook ships the instruction block of 020 §3.2 instead; a field the harness does not know is omitted, not guessed.
4. **Validate offline first.** Every package is checked by a local script before anything is published; a published channel is never the test bench.
5. **Building is free, publishing is not.** Generating, validating and installing into a temporary HOME need no one's yes. Anything that makes a package visible to other people needs the owner's explicit yes, per channel and per version (section 6).
6. **No private data in a package.** The privacy search of 029 §7.4 runs over each generated package; manifests name no organization, path, account or client. One exception is stated, not hidden: 029 §7.4 flags account names, and the manifests copy `author` ("Luiz Filipe Perez") and `repository` (`github.com/luiz-filipe-perez/aipex`) from `.claude-plugin/plugin.json:5-8`. Whether those two fields appear in a public package, and with what value, is the owner's call (K3, question 7 and 029 §12 item 2, which renames the repository). Until the owner decides, the search **allowlists exactly those two fields by name**, with the value taken from `plugin.json`; any other hit, or the same text in any other field or file, still fails.
7. **No new runtime.** A package contains the same Node scripts AIPEx already has (`engines.node >= 18`); no channel gets a build step, a bundler or a network call at install time.
8. **A channel needs its adapter first.** Cursor and Copilot are not packaged until 031 has created their adapter record (state `adapter`, 031 §3.1: proofs P1 and P2 hold), because the package is validated against, and compared with the output of, an adapter and an `aipex/install.mjs` path that do not exist today. Until then v1 is **Gemini only** (it has an adapter record); `aipex package cursor|copilot` exits 3 with a message naming 031 and the missing state, and `all` builds the channels whose adapter state allows it. The order of channels is also pending the owner (question 2).

## 3. Contract

### 3.1 Source of truth and generator

A new command `aipex package <channel>` (`channel`: `cursor`, `copilot`, `gemini`, `all`) in `aipex/scripts/package.mjs`, with its logic in `aipex/scripts/lib/package-core.mjs`, writes one directory per channel under `dist/<channel>/` (git-ignored, never committed: the repository has no `.gitignore` today, so one is added, section 10). It uses the config envelope and exit codes of [012](012-config-management.md) §2.2 (0 ok, 2 usage, 3 validation failure). It reads only the repository, writes only `dist/`, and makes no network call. `--out <dir>` (default `dist/`) moves the output root: the command then deletes and recreates `<out>/<channel>` recursively (a message says so when it replaced a folder), and writes nowhere else. A symlink inside a source folder is never copied; it is left out and reported as `PKG_SYMLINK_DROPPED`. `--check` builds into a temporary directory and compares with the manifest rules of 3.2 to 3.4 without leaving files.

Inputs: `aipex/.claude-plugin/plugin.json` (name, version, description, author, license, repository), `aipex/skills/`, `aipex/agents/`, `aipex/hooks/`, `aipex/method/`, `aipex/schemas/`, `aipex/templates/`, `aipex/scripts/`, `assets/`. Outputs per channel are listed below. Paths are relative to the AIPEx base (`aipex/` after the fork, the repository root before it).

### 3.2 Gemini extension

Gemini CLI extensions are a directory with a `gemini-extension.json` manifest (`name`, `version`, optional `description`, `contextFileName`, `mcpServers`, `excludeTools`; **verify** the current field list). Installed by `gemini extensions install <git url or local path>`; the public listing is by repository topic or registry (**verify** which; this is a publish step).

| Package part | Source | Note |
|---|---|---|
| `gemini-extension.json` | generated | `name: aipex`, `version` from 2, `contextFileName: GEMINI.md` |
| `GEMINI.md` | `aipex/templates/AGENTS.fragment.md` plus the role and resolver pointers | the same managed block the installer writes, so the extension and `aipex/install.mjs --harness gemini` give one result |
| `aipex/agents/*.md`, `aipex/skills/` | the four role files and skills, frontmatter limited to fields Gemini reads (020 §3.1: no effort) | `.gemini/agents` layout inside the extension (**verify**) |
| hook | none in the first version | 020 §3.1 lists `SessionStart` for Gemini via `settings.json`; an extension may not be allowed to set it (**verify**); in v1 the `GEMINI.md` block carries the role check (020 §3.2) |
| `aipex/scripts/`, `aipex/bin/` | copied | Node, same files |

The extension must not write outside its own directory at install time and must not edit the user's `settings.json`; the installer path remains the way to get hooks.

### 3.3 Cursor plugin

Cursor reads rules from `.cursor/rules/*.mdc`, skills from `.cursor/skills/`, `.agents/skills/` or `.claude/skills/`, agents from `.cursor/agents/` (it also reads `.claude` agents) and hooks from `.cursor/hooks.json` (020 §3.1). Cursor has a plugin and marketplace format with its own manifest (`.cursor-plugin/plugin.json`, **verify** name, location and whether a marketplace file is separate). Because Cursor already reads `.claude/skills/` and `.claude` agents, the package can be thin.

| Package part | Source | Note |
|---|---|---|
| plugin manifest | generated | `name`, `version`, `description`, `author`, `license`, `repository`, `logo` from `assets/icon.png` |
| `aipex/skills/`, `aipex/agents/` | the same folders | frontmatter checked against the Cursor row of the 020 §3.1 matrix |
| `rules/aipex.mdc` | generated from `aipex/templates/AGENTS.fragment.md` | `alwaysApply: false` with a short description so it costs no context until relevant ([014](014-token-budget.md)); no unconditional rule |
| `aipex/hooks/hooks.json` | generated | maps `SessionStart` to `sessionStart` running `node aipex/scripts/role.mjs context --stdin`, **not in v1** (question 3, proposed): v1 ships the rule only, and the rule carries the role check; the hook is added after a live check that the Cursor hook output contract (**verify**) accepts the same JSON envelope |

### 3.4 Copilot package

Copilot reads `.github/copilot-instructions.md`, `AGENTS.md`, skills from `.github/skills/` or `.agents/skills/`, agents from `.github/agents/*.agent.md` and hooks from `.github/hooks/*.json` (020 §3.1). Copilot also has an agent plugin concept for its CLI and for VS Code (**verify**: manifest name and place, marketplace file, and whether both surfaces share one format). The Claude marketplace manifest layout may be accepted by Copilot's plugin installer (**verify**; if so the Claude manifest is reused and this section shrinks to validation only).

| Package part | Source | Note |
|---|---|---|
| plugin manifest | generated | same metadata as 3.3, from 2 |
| `aipex/agents/*.agent.md` | role files renamed to the `.agent.md` suffix | frontmatter `name`, `description`, `model`, `tools`; a role's model field is the Copilot value from the catalog ([010](010-router.md) §3.4) or omitted |
| `aipex/skills/` | same folders; Copilot also reads `.claude/skills/` (020 §3.1), which K6 relies on | |
| hook | none in v1, same rule as Cursor (question 3); a later version may add `sessionStart` only | the instruction snippet below carries the role check |
| instructions | the AIPEx block for `.github/copilot-instructions.md`, delivered as a documented snippet, not written into a user's repository | a plugin must not edit the user's repository files |

### 3.5 Where the manifests live after the fork

| Channel | Manifest location in the repository | Touches AIPe's tree? |
|---|---|---|
| Claude (exists) | `aipex/.claude-plugin/` plus the root `.claude-plugin/marketplace.json` of 029 §12 item 1 | one new root file, already allowed (029 §3.3 item 3) |
| Gemini | none committed: `dist/gemini/` is built; publishing a release asset or a dedicated repository carries it | no |
| Cursor | none committed: `dist/cursor/` | no |
| Copilot | none committed: `dist/copilot/` | no |

Committing no per-channel manifest at the root keeps every package out of the merge surface of 029 §5.4. If a channel proves to install only from a repository root, the answer is a dedicated packaging repository or a release asset built by step 4 of section 6, never a root file in the fork (open question 1).

### 3.6 Version and compatibility

The version is `aipex/.claude-plugin/plugin.json` `version`; `aipex/package.json` must equal it (a test, today they match at `0.1.0`). `aipex package` fails (exit 3) when they differ or when a generated manifest carries another version. The AIPe compat line comes from `UPSTREAM.md` (029 §5.5), which exists only after 029 step 11 (the fork). So the rule is two-phase: **before the fork** there is no `UPSTREAM.md`, the compat note reads `AIPe compat: none (pre-fork)` and the command still runs (this is what P1 tests); **after the fork** `UPSTREAM.md` is required and a missing file or one with no compat line fails with exit 3. Every package records the compat note above in its description or notes, so a person can tell which AIPe version the bundle was tested with. A package for a channel is released only with an AIPEx tag; a channel never gets a version the others lack, except a packaging-only patch, written `X.Y.Z-pkg.N` (proposal, pending the owner: open question 4; until answered, a manifest fix waits for a full AIPEx patch release).

### 3.7 Validation

`aipex package --check` and `aipex/tests/package.test.mjs` verify, with no network:

1. JSON manifests parse; required fields per channel exist; fields marked **verify** and not yet recorded in step 1 are absent.
2. Name, version, license and repository equal the source of truth (2, 3.6).
3. Every skill and agent file has the frontmatter fields its channel allows and none it forbids; no skill name collides with an AIPe skill (029 §3.2).
4. Every file a manifest names exists inside the package; no path escapes the package (`..`, absolute path, symlink out).
5. Hook commands run under plain Node and return valid JSON (`{}` outside a workspace), as [007](007-plugin-and-hooks.md) §4.
6. Size and cost: description and always-loaded text stay within the caps of [014](014-token-budget.md); a package larger than 2 MB, or with a binary other than the icon, fails.
7. The privacy search of 029 §7.4 over the whole package finds nothing, apart from the two allowlisted fields of principle 6.
8. Install smoke: for each channel whose CLI exists on the machine, install the package into a temporary HOME (`agentop run --rm`, or a `HOME=$(mktemp -d)` for the harness) and confirm the CLI lists it. It runs offline (a local path or directory, never a URL), never logs in and never touches the owner's account (031 §4); a CLI that requires a login or the network to install is `skipped` with that reason, never `passed`. A missing CLI is `skipped` too.

The smoke result is recorded in a short file per release, like [RELEASE-0.2.0-GATES](RELEASE-0.2.0-GATES.md), so "validated" always names what ran.

### 3.8 Channel boundary for native hooks (Spec 046 F4)

A package channel (Gemini extension, Cursor plugin, Copilot package) never carries the Codex or Gemini hook entries of Spec 046, and never writes to a trust store. Those entries are project-scoped, installed only by `aipex` into the workspace through the ownership layer (`.codex/hooks.json`, `.gemini/settings.json`), and stay inactive until the user trusts them. The extension manifest ships skills and commands only; hooks inside it would be a second owner of the same behaviour and would bypass the project's trust gate. Codex plugin hooks are `unsupported` in the proven build (`plugin_hooks` removed).

### 3.9 Codex channel and Gemini smoke (Spec 046, slice F8)

- **Gemini.** `aipex package gemini --check --smoke` checks the package and, when the `gemini` CLI is on the PATH, validates and installs it in a temporary HOME, with a closed proxy and usage statistics off (022 §3.5), and confirms it is listed; without the CLI the smoke is `skipped` with a reason, never `passed`.
- **Codex, behind a feature flag.** `aipex package codex` is off by default: without `--feature-codex` (or `AIPEX_FEATURE_CODEX_PACKAGE=1`) it exits 2 and says how to turn it on; `all` leaves it out. When on, it builds `dist/codex/` (`.codex-plugin/plugin.json`, `AGENTS.md` context, filtered agents, skills, method, schemas, scripts, bin), runs the same checks as the other channels (manifest, front matter, size, context budget, privacy) and is reproducible. Hooks never ship in a Codex plugin (`plugin.hooks` is unsupported on the version seen). Its smoke is `skipped` until an offline `codex plugin` install is verified live; the manifest layout is therefore a candidate, not a promise, and the flag stays off until the owner validates it.
- **Evidence.** Install, reinstall (same bytes) and uninstall (original bytes back) of claude, codex and gemini are covered in `tests/package.test.mjs`; the release gate that refuses unproven native capabilities is [022](022-verification-release.md) §3.5.

## 4. Limits

- Cursor, Copilot and Gemini fields marked **verify** are not facts yet. Until step 1 of section 6 records them, no package is released.
- Native packaging does not change what a harness can do: no router enforcement, no `usage` reader, no hook where the harness has none (020 §3).
- Tier 2 harnesses (Kimi, Windsurf, Aider, Zed) are not covered.
- A package does not install the Claude-specific `.claude-plugin/` content; Claude users keep the existing path.
- No telemetry, no update ping, no network call from any package.
- Auto-update is whatever the channel does on its own; AIPEx adds none.

## 5. Acceptance criteria

- **P1** `aipex package all` on a clean checkout (before the fork, so with the `none (pre-fork)` note) writes `dist/<channel>/` for every channel whose adapter state allows it (principle 8: Gemini alone until 031 lands, then also `dist/cursor/` and `dist/copilot/`), exits 0, and a second run is byte-identical (deterministic).
- **P2** A manifest with a version different from `plugin.json` makes `aipex package` exit 3 and name the field.
- **P3** A skill with a frontmatter field the channel forbids, or a name equal to an AIPe skill, fails `--check`.
- **P4** A manifest naming a missing file or a path outside the package fails `--check`.
- **P5** The package hook, run with no workspace, prints `{}` and exits 0 (007 §4).
- **P6** The privacy search (029 §7.4) over each package finds nothing; a planted path makes it fail.
- **P7** `git status` after `aipex package all` shows no tracked file changed (only `dist/`, git-ignored).
- **P8** No file under AIPe's root tree is edited by this work (029 A2).
- **P9** Each channel's install smoke either passes in a temporary HOME or is recorded as `skipped` with the reason; the release record lists which.
- **P10** A fresh workspace with a package installed injects no more than the 1,200 characters of role context ([007](007-plugin-and-hooks.md) §3) and zero outside a workspace.

## 6. Plan and authorizations

| # | Step | Authorization |
|---|---|---|
| 1 | Read each channel's current public manifest documentation and replace every **verify** in 3.2 to 3.4 with a recorded fact and a date | none (read only) |
| 2 | Implement `aipex package`, `package-core.mjs`, `aipex/tests/package.test.mjs`, the privacy and path checks | none (local, additive; after the fork, on a branch of it) |
| 3 | Run `--check` and the install smoke in a temporary HOME, offline and without login; record the result | none (local; never in the owner's real HOME or workspace) |
| 4 | Build release assets: attach `dist/<channel>.zip` to a draft or local release record | none while local; creating a GitHub Release, even a draft, is **GitHub** |
| 5 | **Publish**: create a public repository or topic for a channel, submit to a Cursor or Copilot marketplace, tag the extension for the Gemini gallery, open an account on a marketplace | owner yes, per channel and per version; includes the account that publishes and the name shown |
| 6 | Update `README` install sections and `llms.txt` with the new install lines | none to write; goes out only with a published channel |

A lead's delegation covers steps 1 to 3 and 6 as text. It does not cover step 5 nor any GitHub action (029 §8 rule). Step 5 also waits for 029 steps 7 and 8 (the fork exists and its history is applied) and for the owner to make the repository public, which is 029 §12 item 8: the fork stays unpublished until the owner says so, and a package can only point at a repository people can read.

Safe to automate (CI or script, no human): generation, validation, the smoke in a temporary HOME, a version-consistency check on every pull request, a check that a tag builds all packages. Never automated: the publish step, account creation, a version bump on a published channel, and anything that signs in with the owner's account. Releases are by hand until the owner makes the prerelease public ([029](029-fork-of-aipe.md) §12 item 10: tag and GitHub Release from `aipex/`); attaching `dist/<channel>.zip` to a release is part of that manual step. An automated attach on a tag would be a GitHub action and is left to the owner (a later decision, not part of this spec).

## 7. Risks

| # | Risk | Mitigation |
|---|---|---|
| K1 | A harness format changes and a published package breaks | step 1 dates each fact; `--check` runs on every pull request; compat note in each package |
| K2 | A channel needs the manifest at the repository root, which is AIPe's tree | 3.5: dedicated packaging repository or release asset; never a root file |
| K3 | A marketplace listing or manifest shows the owner's name, account or repository before the owner decided | publish is step 5, owner yes, per channel; `author` and `repository` are the only allowlisted fields of the privacy search (principle 6) and their value is the owner's call |
| K4 | Packages drift from `aipex/install.mjs` output | one source: both read the same templates; a test compares the instruction block |
| K5 | A package edits the user's files or settings | forbidden by 3.2 and 3.4; check 4 and a smoke that diffs the temporary HOME |
| K6 | Cursor and Copilot read `.claude` folders, so AIPEx loads twice when the Claude plugin is also installed | a test installs both into a temporary HOME and counts injected context (P10); document the case in README |
| K7 | A packaged name collides with an AIPe plugin or skill after the fork | 029 §3.2 collision test runs over each package |

## 8. Open questions

1. **Root-only channels.** If a channel installs only from a repository root, which do we prefer: a dedicated packaging repository, or a release asset? Proposed: release asset first; a repository only if the channel refuses it.
2. **Which channels first.** Gemini (a directory, simplest, no hook) then Cursor then Copilot, or only the ones the owner uses? Proposed: Gemini first (it has an adapter, principle 8); Cursor and Copilot built offline once 031 gives them an adapter; publish only the ones the owner chooses.
3. **Hooks in packages.** Ship the `SessionStart` hook in Cursor and Copilot packages, or only the instruction block until a live check of each harness's hook contract (020 §3.1 hooks column; 031 covers usage readers, not hooks)? Proposed: instruction block only in the first release; hook after a live check. The tables of 3.2 to 3.4 already follow this proposal.
4. **Package-only patches.** Allow `X.Y.Z-pkg.N`, or force a full AIPEx patch release for a manifest fix? Proposed: the suffix, never on the Claude plugin.
5. **Name.** 029 §12 item 2 chose a fork with a new name. Do package names follow it? Pending the owner; proposed: package `name` stays `aipex`; only the repository URL follows. Until answered, the generator reads `name` from `plugin.json` and fixes none.
6. **Where the generator lives.** A new `aipex package` command, or a sub-mode of `aipex/install.mjs`? Proposed: separate command; the installer writes to a person's machine, the packager does not.
7. **Marketplace accounts.** Which account owns each listing, and does the owner want a different public name from the repository's? Owner's call, needed before step 5.

## 9. Test plan

| Layer | Proof |
|---|---|
| Core | `aipex/scripts/lib/package-core.mjs` is pure (no fs, env or clock): manifest generation, frontmatter filtering, version equality, path-escape check; table tests with synthetic inputs (P2, P3, P4) |
| Determinism | build twice into two directories and compare byte for byte; sorted file order, fixed mtimes (P1) |
| Version gate | mutate `plugin.json` or `package.json` in a scratch copy: exit 3 names the field (P2); pre-fork `UPSTREAM.md` absent: exit 0 with the `none (pre-fork)` note; post-fork absent: exit 3 (3.6) |
| Adapter gate | `aipex package cursor` and `copilot` exit 3 naming 031 while their adapter record is absent; pass once it exists (principle 8) |
| Privacy | plant a home path, an email and an account name in a scratch copy: search fails (P6); `author` and `repository` equal to `plugin.json` pass, the same text in another field fails |
| Hook | run the generated hook, if any, with no workspace: prints `{}`, exit 0 (P5); context under 1,200 chars in a fresh workspace (P10) |
| Repo hygiene | `git status` after `aipex package all` shows no tracked change (P7); `dist/` is matched by `.gitignore`; no file under AIPe's root tree edited (P8) |
| Smoke | per channel in a temporary HOME, offline, no login; `skipped` with a reason when the CLI is absent or needs a login (P9); diff the temporary HOME to prove no user file edited (K5) |
| Double load | install the Claude plugin and a Cursor/Copilot package in one temporary HOME and count injected context (K6, P10) |
| Mutation (scratch copy) | drop a manifest file, add a forbidden frontmatter field, name a skill like an AIPe skill: `--check` fails each time (P3, P4, K7) |

Node 24 and 18, with the rest of `aipex/tests/`. Live publishing is never tested by an agent (section 6 step 5).

## 10. Changes required elsewhere

| File | Change |
|---|---|
| `.gitignore` (new) | create it with `dist/` (the repository has none today; P7 and 3.1 depend on it) |
| `specs/020-harness-contract.md` out-of-scope line | replace "native packaging" with a pointer to this spec; no change to §3.1 beyond what 031 asks |
| `specs/ROADMAP.md` §2 | move the "marketplace packaging" row to §1 with this spec; note its dependency on 031 |
| `specs/README.md` | row for 032 (already added with the draft); status change once approved |
| `specs/031-tier2-live-verification.md` | its out-of-scope note already names this spec; add the reverse pointer "packaging of Cursor and Copilot waits on the adapter state of 3.1" |
| `README.md`, `llms.txt` | install lines per channel, written as text now but released only with a published channel (6 step 6) |
| `specs/029-fork-of-aipe.md` | none; this spec only cites §3.3 item 3, §5.4, §7.4, §8, §12 items 1, 2, 8, 9, 10 |
| Code (successor of `PHASE2-CODE-CHANGES.md`) | `aipex/scripts/package.mjs`, `aipex/scripts/lib/package-core.mjs`, `aipex/tests/package.test.mjs`; paths become `aipex/scripts/...` in the fork (029 §12 item 5) |
