# Spec 029: AIPEx as a real fork of AIPe

Status: approved by the owner 2026-11-26; fork created and populated 2026-12-01 (§12.2); contract check (035) and first-sync check (036) implemented; first real sync, old-repository rename and first contribution pending (audited 2026-12-02, see [STATUS-AUDIT](STATUS-AUDIT.md)). Scope: how the AIPEx repository becomes a derivation (fork) of the AIPe open source project, how it keeps receiving AIPe updates, how it coexists with an installed AIPe, and how improvements flow back. No code and no repository change in this spec; every step that touches GitHub or history is listed in section 8 with the authorization it needs.
Related: [008](008-installer.md) (installer, runtime copy), [007](007-plugin-and-hooks.md) (plugin, marketplace, hooks), [015](015-state-paths-migration.md) §3.1, §3.3 (the `.aipe/` read-only rule), [026](026-sync-upstream.md) (policy proposal command; a different "upstream", see 2.1), `NOTICE`, `LICENSE`.

Facts about AIPe below were read from its public GitHub repository on 2026-11-26 (README, CONTRIBUTING, RELEASING, CHANGELOG, `package.json`, `.claude-plugin/plugin.json`, directory listings). They can drift; section 8 step 1 re-reads them before anything is done.

## Index

1. [Problem](#1-problem)
2. [Principles and vocabulary](#2-principles-and-vocabulary)
3. [Layout](#3-layout)
4. [History](#4-history)
5. [Sync strategy](#5-sync-strategy)
6. [Coexistence with an installed AIPe](#6-coexistence-with-an-installed-aipe)
7. [Contributing back](#7-contributing-back)
8. [Plan and authorizations](#8-plan-and-authorizations)
9. [Risks](#9-risks)
10. [Acceptance criteria](#10-acceptance-criteria)
11. [Open questions](#11-open-questions)

## 1. Problem

Today AIPEx is a separate repository with 50 commits and no shared history with AIPe. It is described as an add-on installed on top of AIPe (`package.json`, `.claude-plugin/plugin.json`). The owner decided that AIPEx is a derivation of the AIPe open source project of its author, with these fixed points:

- both are MIT; authorship is mixed and already recorded (`LICENSE`, `NOTICE`, `README.md`);
- AIPe stays the official base;
- AIPe may adopt things from AIPEx;
- AIPEx receives AIPe's updates.

"Derivation" is not yet true in the one sense Git can check: there is no common ancestor, no `upstream` remote, no way to ask "what did AIPe change since the version AIPEx was last compatible with". Without one, updates are copied by hand, a contribution back cannot be a normal pull request, and GitHub shows the repository as unrelated.

Two stacks make this non-trivial. AIPe is TypeScript on Bun: one CLI (`src/cli.ts`, about 28 command folders under `src/`) compiled to standalone binaries, tests with `bun:test`, strict `tsc`, Preact dashboard, a release bot, version 1.19.0 at the time of reading. AIPEx is Node ESM (`>=18`, `node --test`), scripts under `aipex/scripts/`, method documents under `aipex/method/`, specs under `specs/`. Their root files overlap: `README.md`, `LICENSE`, `AGENTS.md`, `package.json`, `.claude-plugin/plugin.json`, `aipex/skills/`, `aipex/hooks/`, `aipex/scripts/`, `aipex/bin/`, `specs/`, `.gitignore`, `.github/`.

## 2. Principles and vocabulary

1. **Never edit upstream files in place.** Every path that exists in AIPe at the synced commit is treated as read-only in the fork, with the short exception list of 3.3. This is what keeps merges near empty.
2. **AIPe stays the base, not a dependency to be hidden.** AIPEx does not rename or re-badge AIPe's code, and keeps its copyright line (`LICENSE`).
3. **Add-on semantics survive.** A person who has AIPe installed adds AIPEx without losing or duplicating anything; `aipe upgrade` keeps working (006, 007).
4. **Sync is explicit and reviewable.** Updates arrive as pull requests on the fork, never as an automatic push.
5. **Nothing private leaves.** No sync, workflow or contribution carries a workspace, account, spend or customer fact. Contributions to AIPe contain only generic code and docs (7.4).
6. **Mixed authorship stays visible.** History keeps each author's commits (4.2); `NOTICE` keeps both lines.

### 2.1 Words used here

| Term | Meaning in this spec |
|---|---|
| **AIPe upstream** | the GitHub repository `blpsoares/aipe`, branches `main` (released) and `dev` (integration) |
| **the fork** | the AIPEx repository after this spec is applied |
| **`.aipe/` folder** | the optional policy folder that [026](026-sync-upstream.md) calls "upstream". It is a workspace folder, not a Git remote, and has no relation to the AIPe upstream. To avoid confusion, section 11 asks whether 026 should say "policy folder" instead |
| **AIPEx tree** | the subfolder `aipex/` of the fork (3.1) |

## 3. Layout

### 3.1 Recommendation: upstream at the root, AIPEx in `aipex/`

The fork keeps the AIPe tree at the repository root, byte-identical to the synced upstream commit, and moves everything that is AIPEx's into one subfolder:

```text
/                         <- AIPe tree, as upstream (src/, skills/, hooks/, bin/, scripts/, kits/, docs/, specs/, .claude-plugin/ ...)
├── NOTICE                <- new file, not in upstream
├── UPSTREAM.md           <- new: last synced tag/commit, compat matrix (5.5)
├── .github/README.md     <- new: the fork's landing page (3.3); GitHub shows it instead of the root README.md
└── aipex/                <- the AIPEx tree
    ├── .claude-plugin/   (plugin.json "aipex", marketplace.json)
    ├── skills/ hooks/ method/ agents/ schemas/ templates/ assets/
    ├── scripts/ bin/ install.mjs package.json
    ├── specs/ plans/ tests/
    ├── AGENTS.md  README.md  README.pt-BR.md  llms.txt
    └── LICENSE           <- the mixed-authorship license that exists today
```

Why a subfolder instead of mixing into the root: every colliding root path in section 1 would become a permanent merge conflict, and several (`aipex/skills/`, `aipex/hooks/hooks.json`, `.claude-plugin/plugin.json`) are files AIPe edits constantly. With the subfolder, a sync that touches only upstream paths cannot conflict with AIPEx work.

How the plugin still installs: `aipex/.claude-plugin/marketplace.json` lists the plugin with `"source": "./"` relative to `aipex/`, and the install command points at that subfolder. Whether Claude Code's `plugin marketplace add` accepts a marketplace in a subfolder, or only at the repository root, is checked first (section 8 step 2, open question 1). If it needs the root, the fallback is a root-level `.claude-plugin/marketplace.json` that is the one allowed edit in 3.3 and whose only plugin entry has `"source": "./aipex"`.

Alternative A: root is AIPEx, upstream under `vendor/aipe/` (subtree). Rejected as default: it gives no merge tooling for free, and a GitHub fork cannot open normal PRs from a vendored copy.
Alternative B: keep two repositories and only add an `upstream` remote and a tracking file. Cheapest, but nothing is "derived" for GitHub, and the PR path of section 7 is clumsy (open question 2).

### 3.2 What belongs to whom

| Belongs to AIPe (do not edit) | Belongs to AIPEx |
|---|---|
| everything at the root at the synced commit: `src/`, `aipex/skills/` (`operate`, `review-delivery`, `handoff`, `hire-specialists`, `verify-before-done`, `tdd`, ...), `aipex/hooks/` (`session-start`, `session-end`), `aipex/bin/aipe`, `aipex/scripts/`, `kits/`, `docs/`, `.claude-plugin/plugin.json` (`aipe`), `package.json` and `bun.lock`, `CONTRIBUTING.md`, `RELEASING.md`, `CHANGELOG.md`, `HANDOFF.md`, `OPEN-DECISIONS.md`, `LICENSE`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, root `README.md`, `AGENTS.md` | everything under `aipex/`; root `NOTICE`, `UPSTREAM.md`, `.github/README.md`; AIPEx-only workflows named with an `aipex-` prefix (3.3) |

No AIPEx skill may reuse the name of an AIPe skill. Today they differ (`operate-laws`, `leadership`, `dispatch`, `proportional-checks` against `operate`, `handoff`, `hire-specialists`, ...), and a test in the AIPEx suite lists AIPe's skill folder names at the synced commit and fails on a collision (10, A6).

### 3.3 Allowed edits to upstream files

Exactly these, each recorded in `UPSTREAM.md` with the reason:

1. `.github/workflows/release.yml` and `.github/dependabot.yml`: disabled or neutralized in the fork. AIPe's release job publishes binaries and releases under AIPe's identity and domain; the fork must never do that (9, R3). The disabling is a one-line `if: github.repository == 'blpsoares/aipe'` guard, so the merge conflict surface is one line and the intent is explicit.
2. `.github/workflows/ci.yml`: unchanged. It runs AIPe's own gate on the fork, which proves the merged upstream still builds. AIPEx's own suite runs from a new `aipex-ci.yml`.
3. A root `.claude-plugin/marketplace.json`, only in the fallback of 3.1.
4. `bunfig.toml`: `[test] pathIgnorePatterns = ["aipex/**"]`, so `bun test` does not run AIPEx's Node test files.

Everything else stays as upstream. If AIPEx needs a change in AIPe's code, that change goes to AIPe as a PR (section 7) and the fork carries it only as a temporary, listed patch.

## 4. History

### 4.1 Options

| Option | What it does | Cost |
|---|---|---|
| **H1 (recommended)** rewrite AIPEx history into `aipex/`, then merge into the fork | on a throwaway clone of the current AIPEx repository, move every file under `aipex/` for all 50 commits (`git filter-repo --to-subdirectory-filter aipex`); in the fork, `git merge --allow-unrelated-histories` that result | AIPEx commit SHAs change; every AIPEx commit and author is kept; `git log -- aipex/` shows the full story |
| H2 | squash the current AIPEx tree into one commit on the fork | simple, loses the 50 commits and their authorship granularity; conflicts with principle 6 |
| H3 | keep the current history as is, add `upstream` remote, merge `upstream/main` with `--allow-unrelated-histories` | no rewrite, but the merge brings AIPe's tree into AIPEx's root, colliding with every root file of section 1; the layout of 3.1 is then impossible |

### 4.2 Required properties of H1

- Author and committer lines of every commit are preserved; the `Co-Authored-By` trailers stay.
- The old repository state is kept as an immutable tag `pre-fork-2026-11-26` and a bundle in `~/aipex-backup/` before anything is rewritten. The old SHAs remain reachable by that tag so specs and review notes that cite a SHA can be resolved.
- Open branches and worktrees (27 branches, 26 worktrees at the time of writing, including `phase3/*`, `specs/*`, `qa/*`) are not rewritten silently. Rule: land or abandon each one first; a branch that cannot be landed is rebased with `git rebase --onto` onto the rewritten history by the owner's decision, one at a time (open question 4). Until then the migration does not start (R5).
- Paths cited inside specs (`aipex/scripts/lib/paths.mjs:15`) are relative to the AIPEx tree and become `aipex/scripts/lib/paths.mjs:15`. The specs state at the top that paths are relative to `aipex/`; a bulk rewrite of cited paths is a later, separate change (open question 5).
- `README.md` text that says "add-on installed on top of AIPe" is updated to say "derivation of AIPe that installs as an add-on" in the same change that applies the layout.

### 4.3 What does not change

The mixed-authorship notice, `LICENSE` and `NOTICE` (already committed) keep their content. In the fork, the root `LICENSE` is AIPe's own, unedited, and `aipex/LICENSE` carries the two copyright lines; the `NOTICE` at the root points at both. Both are MIT, so distributing one tree with both files is compliant as long as each copyright notice is kept.

## 5. Sync strategy

### 5.1 Remotes and branches

| Name | Meaning | Rule |
|---|---|---|
| `origin` | the fork on GitHub | |
| `upstream` | `https://github.com/blpsoares/aipe.git` | fetch only; its push URL is set to an invalid value (`no_push`) so a mistaken push fails |
| `upstream-main` | local and remote branch that mirrors `upstream/main` | fast-forward only; no AIPEx commit ever goes on it |
| `main` | the fork's trunk | receives `upstream-main` by merge (5.2) and AIPEx work by PR |

The sync follows AIPe's released line (`main`, tags `v*`), not `dev`: `dev` is its integration branch and carries the release bot's `chore(release)` commits, which are noise for a consumer. `dev` is fetched too, for the pull requests of section 7.

### 5.2 Merge, not rebase

Updates enter by **merge commit**, in a branch `sync/aipe-<tag>` and a pull request into the fork's `main`. Reasons: the fork's history is public and shared, so rebasing would rewrite published SHAs on every sync; a merge commit records exactly which upstream commit was absorbed; and with the layout of 3 the merge should touch only upstream paths. Rebase is allowed only on a private topic branch and never on `main` or `upstream-main`.

### 5.3 Cadence and trigger

- On each new AIPe tag `v*` (about as often as AIPe promotes `dev`; CONTRIBUTING.md says promotions are batched on purpose).
- A scheduled, read-only job in the fork (`aipex-upstream-watch.yml`) compares `upstream/main` with `UPSTREAM.md` and opens an issue "AIPe <tag> available" with the list of changed paths. It does not merge. It runs on the fork's own schedule and sends nothing to AIPe.
- Because AIPe's version is committed by its bot on `dev` and a single-source `plugin.json` is mirrored into four files, the merge brings those files too; the fork never runs `aipex/scripts/bump-version.ts` and `bun run version:check` is not part of AIPEx's gate (only AIPe's `ci.yml` runs it on the fork, as 3.3 item 2).

### 5.4 Conflicts

| Case | Handling |
|---|---|
| none (the expected case) | merge, run both gates (5.6), PR |
| upstream edits a file the fork was allowed to edit (3.3) | resolve in favor of upstream, then re-apply the one-line guard |
| upstream adds a path that already exists under the same name at the root of the fork | cannot happen for `aipex/` content; if it happens for a root file the fork added (`NOTICE`, `UPSTREAM.md`, `.github/README.md`), rename the fork's file and record the rename here |
| upstream renames or removes something the AIPEx tree reads (for example the `aipe` binary name, a skill name, a `.aipe/` folder layout, the `session-start` hook contract) | not a Git conflict: caught by the compatibility checks of 5.6; handled as a fix in `aipex/`, never by editing upstream |
| a temporary patch carried on upstream files (3.3, last line) conflicts | drop the patch if AIPe merged the PR, else re-apply it and keep the PR open |

### 5.5 `UPSTREAM.md`

One human file at the root, rewritten by the sync PR: last synced tag and commit, date, the list of temporary patches and 3.3 edits with their reason, and the compatibility line "AIPEx x.y.z tested against AIPe a.b.c". A test (10, A5) checks that the file's commit exists in the `upstream` history.

### 5.6 What a sync PR must prove

1. AIPe's own gate on the fork: `bun install`, `bun run typecheck`, `bun test`, `bun run build:host`, boot smoke (its CI sequence in CONTRIBUTING.md).
2. AIPEx's gate: `npm test` from `aipex/` on Node 18 and current (AGENTS.md), including `aipex/tests/budget.test.mjs` (014).
3. A **contract check** that reads the upstream tree and asserts what AIPEx depends on: the names of the skill folders (no collision, 3.2), the `aipe` binary name, the plugin name `aipe`, the hook names `session-start` and `session-end`, and the `.aipe/` folder files AIPEx reads (015 §3.3). A failed check blocks the merge and says which AIPe change broke which AIPEx assumption.

## 6. Coexistence with an installed AIPe

1. **Two plugins, two names.** The fork's root keeps AIPe's plugin manifest (`aipe`), but the AIPEx marketplace lists only the plugin `aipex` (3.1). A person installs AIPe from AIPe's own marketplace as today and AIPEx from the fork's. The fork never asks anyone to install AIPe's plugin from the fork.
2. **Two runtimes, two homes.** AIPe's binary `aipe`, its state, its upgrader are untouched. AIPEx keeps `~/.aipex/` and `<workspace>/.aipex/` (015). The two do not share a file; the only crossing is the existing read-only access to `.aipe/` (015 §3.3, principle 1 of 026).
3. **`aipe upgrade` is unaffected** and must stay so: a test installs AIPEx into a temporary HOME next to a stub AIPe and checks that no AIPe file changed, as the installer test already does for the current layout (008).
4. **Hooks add, never replace.** AIPEx's `SessionStart` adds context next to AIPe's `session-start` hook (007); if AIPe changes its hook contract, the check of 5.6 item 3 fails first.
5. **The full AIPe source in the fork is not shipped to users.** The installer copies only `aipex/` into the runtime (008 §2). A person who wants AIPe gets it from AIPe. This keeps AIPEx small (014) and keeps AIPe the official distribution.
6. **Policy proposal command.** `aipex sync-upstream` (026) continues to write proposals for the `.aipe/` folder; it has nothing to do with the Git sync of section 5.

## 7. Contributing back

### 7.1 What AIPe's CONTRIBUTING requires (read 2026-11-26)

- branch from `dev` and open the PR against `dev`; never against `main`;
- test-first, `bun:test` in `src/<module>/__tests__/`; a behavior change without a test is not reviewable;
- English-only code, comments, strings, docs and commit subjects;
- Conventional Commits, because the release bot computes the version from them; a malformed subject silently becomes a patch;
- CI sequence green locally: `bun install`, `bun run version:check`, `bun run typecheck`, `bun test`, `bun run build:host`, boot smoke;
- evidence in the PR description (commands and output), per its PR template;
- do not touch the version;
- changes to `aipex/skills/*/SKILL.md` or personas: read `skills/authoring-rules/SKILL.md` (AIPe's, at the repository root) first;
- cross-repo concerns (the `agentop` binary, the marketplace plugin) are out of scope for a PR there.

### 7.2 What can go back, and what cannot

AIPEx is Node ESM and AIPe is TypeScript on Bun, so AIPEx code is not copy-pasteable into AIPe. What is contributable is the **idea plus a spec**, and then a TypeScript implementation with `bun:test` tests written for AIPe's conventions. A candidate list, to be decided by the owner (open question 7): the proportional-checks and leadership method text, role registry ideas, the token-budget tests, `status` and `runtime gc` behavior. Anything that depends on AIPEx-only state (`~/.aipex/`, the router, Cortex, the value ledger, the Agentistics adapter) stays in AIPEx unless AIPe's maintainer asks for it.

### 7.3 Flow

1. The owner picks an item and states it in a one-paragraph proposal (an issue in AIPe, or a message to its maintainer first; open question 8 asks which). No PR is opened before the maintainer has seen the idea, because AIPe's process is unusual and it owns its direction (principle 2).
2. A branch `contrib/<topic>` in the fork is created from `upstream/dev`, not from the fork's `main`, so it contains no AIPEx file.
3. The change is written to 7.1, in English, with tests and the evidence block.
4. The PR is opened from the fork to `blpsoares/aipe`, base `dev`. Only the owner opens it (8, authorization).
5. After AIPe merges it, the next sync (5.2) brings it back, and any temporary patch of 3.3 for the same change is removed.

### 7.4 Privacy check before every contribution

A reviewer other than the author runs a search over the diff and the PR text for: absolute home paths, account names, emails, plan or spend figures, company or customer names, workspace names, and the `.aipex/` state paths. Any hit blocks the PR. Fixtures use invented names (as the router fixtures already do).

### 7.5 Candidates and patch export, local only

1. **Commit marking.** A commit declares its upstream eligibility with a git trailer:
   - `Upstream: candidate` — eligible to contribute back to AIPe.
   - `Upstream: fork-only` — stays in the fork.
   - Missing `Upstream:` trailer defaults to `fork-only`. If multiple `Upstream:` trailers exist, the last one wins.
   - Both the trailer key (`Upstream:`) and its value (`candidate`, `fork-only`) are matched case-insensitively (e.g., `upstream: CANDIDATE`).
2. **Scope filter.** Only commits that touch at least one file outside `aipex/` can be candidates. A commit whose changed paths all start with `aipex/` is never a candidate, even if it carries `Upstream: candidate`.
3. **Command.** `node scripts/fork-sync.mjs candidates [--tree <dir>] [--base <rev>] [--export <dir>] [--json]`. Added as a subcommand of `scripts/fork-sync.mjs` (instead of a new script) because `fork-sync.mjs` already owns local-only fork git operations against `UPSTREAM.md` and the 012 JSON envelope.
4. **Base resolution.** When `--base` is omitted, the base commit is read from `UPSTREAM.md` (`Last synced AIPe commit`). Non-merge commits in `<base>..HEAD` are inspected in chronological order. Missing `UPSTREAM.md`, non-git root, or missing base commit exits `3` or `4` without writing anything.
5. **Patch export (`--export <dir>`).**
   - Validates `<dir>` before any write: rejects empty path (exit `2`), symlink on the destination or any ancestor (realpath mismatch against the expected lexical path, exit `4`), non-directory (exit `4`), unwritable parent/destination (exit `4`), or a destination inside the repository root (exit `4`).
   - When there are no candidates, exits `0` with an empty list and writes nothing.
   - For each candidate, generates `git format-patch` in memory and runs the §7.4 privacy check over the patch (subject, body, and diff; excluding only the mbox `From:` author header from email matching): personal home paths, e-mails, tokens/secrets (reusing `scripts/lib/report-core.mjs` `redact` rules), internal hosts/private IPs (`.internal`, `.local`, `.corp`, `.lan`, `.intranet`, `.ts.net`, RFC1918), and `.aipex/` state paths.
   - A patch that fails the privacy check is **not** written to disk and is listed in `rejected` with the matched reason(s).
   - Clean patches are written as `NNNN-<slug>.patch` via `safe-fs.mjs` (`writeGuarded`). When at least one patch is exported, a draft message to the AIPe author (`MESSAGE-DRAFT.md`, adapted from `aipex/docs/OWNER/MENSAGEM-BRYAN.md`, also privacy-checked) is written in `<dir>`.
6. **Local only.** Never runs `git push`, `gh`, email, or any network command.
7. **JSON contract.** With `--json`, outputs one spec-012 envelope (`command: "fork-sync candidates"`, `schemaVersion: 1`, `ok`, `data`, `warnings`, `errors`, `needsApproval: null`).

**Acceptance criteria (7.5):**
1. A clean commit outside `aipex/` with `Upstream: candidate` is listed and exported as a `.patch` file plus `MESSAGE-DRAFT.md`.
2. A candidate commit containing a personal path, e-mail, token, internal host, or `.aipex/` path in its diff or message is rejected with its reason(s) and no `.patch` file is written for it.
3. A commit touching only files under `aipex/` is never listed as a candidate, even with `Upstream: candidate`.
4. A commit without an `Upstream:` trailer or with `Upstream: fork-only` is never listed as a candidate.
5. With no candidates, the command exits `0` with an empty `candidates` list and writes nothing.
6. `--export <dir>` targeting a symlink (including an ancestor symlink), existing regular file, path inside the repository root, or unwritable/invalid path is refused before writing anything.
7. `--json` emits a single spec-012 envelope; no network, push, PR, or email command is ever invoked.

**Known limits (7.5):**
- Personal names (e.g., an owner's name in file contents or filenames) are not detected by the privacy check (consistent with spec 034).
- Secret heuristic: a key containing `password`, `passwd`, `pwd`, `passphrase`, `secret`, `api_key`/`apikey`, `access_key`, `token`, `private_key`, `bearer`, `authorization`, `credentials`, `signing_key`, `master_key`, or whole-word `auth` followed by `:` / `:=` (any value of 4+ characters) or by `=` and a quoted value (4+ characters) blocks the patch, except trivial/type-like values (`string`, `number`, `boolean`, `null`, `bearer`, ... and PascalCase type names without digits, e.g. `Credentials`, `TokenPayload`) and placeholders starting with `<`, `$`, `{` or `(`. Unquoted `key = value` (INI/`.env` style) blocks only when the value contains a digit or is 16+ non-whitespace characters (so short code assignments like `const token = parseToken(x)` and `password = ''` pass). `Authorization: Bearer <8+ chars>` is also blocked via `redact`. Known limits: unquoted `key = value` with 4–15 letter-only characters and values with spaces (e.g. `password: "my pass phrase"`) are not blocked by this heuristic. This favours blocking: false positives are acceptable, leaks are not.
- `--export` refuses a destination with a dangling or traversed symlink, or more than one missing level, with exit 4.
- A mixed commit touching both `aipex/` and files outside `aipex/` exports the full `git format-patch` diff, including its `aipex/` hunks.

## 8. Plan and authorizations

Each step is small, reversible until the step marked, and names whether the owner must say yes first. "Owner yes" means an explicit message from the owner; a lead's delegation does not cover the steps marked **GitHub** or **history**.

| # | Step | Authorization |
|---|---|---|
| 1 | Re-read AIPe's public facts (CONTRIBUTING, `plugin.json`, skill names, license) and update 2.1/7.1 if they drifted | none (read only) |
| 2 | In a throwaway local clone, test the marketplace-in-subfolder question of 3.1 with `plugin marketplace add` on a temporary HOME | none (local) |
| 3 | Decide the open questions 1 to 8 | owner yes (a decision) |
| 4 | Land or abandon each open branch and worktree (4.2) | owner yes per branch that is not already merged |
| 5 | Local backup: tag `pre-fork-2026-11-26` and a git bundle in `~/aipex-backup/` | none (local, additive) |
| 6 | **history** Dry run of H1 in a throwaway clone: `filter-repo`, merge into a local clone of AIPe, run both gates (5.6), report the result and the diff stat | none (local clone only) |
| 7 | **GitHub** Create the fork: `gh repo fork blpsoares/aipe` under the owner's account (the name and the fate of the existing `luiz-filipe-perez/aipex` repository are open question 2). A GitHub fork must be created from AIPe, so the existing non-fork repository cannot be converted in place | owner yes; creates a public repository and notifies AIPe's owner |
| 8 | **history** Apply H1 to the fork: push the merged branch to a branch `import/aipex-history` of the fork, review it, then fast-forward `main` | owner yes; rewrites AIPEx SHAs |
| 9 | **GitHub** Neutralize release automation in the fork (3.3 item 1) before any push to its `main` | owner yes; must precede step 8's fast-forward |
| 10 | **GitHub** Rename or archive the old `luiz-filipe-perez/aipex` repository and repoint `package.json`/plugin `repository` fields | owner yes; changes install URLs |
| 11 | Add `UPSTREAM.md`, `.github/README.md`, `aipex-ci.yml`, `aipex-upstream-watch.yml`, the contract check (5.6), and update `README` wording (4.2) | none beyond step 8 (ordinary commits on a branch of the fork) |
| 12 | First real sync PR (5.2) after a new AIPe tag | owner yes only to merge it |
| 13 | **GitHub** First contribution to AIPe (7.3) | owner yes per PR; also the maintainer's agreement (open question 8) |

Steps 5 and 6 are the point of no return check: if the dry run of step 6 fails either gate, or the owner declines step 7, nothing outside the owner's machine has changed.

Nothing in this plan pushes, creates a repository or edits history until its row says yes. No step sends private data: the fork receives the AIPEx repository that already exists (public by `package.json` `private: false`), and the contribution rules of 7.4 apply.

## 9. Risks

| # | Risk | Mitigation |
|---|---|---|
| R1 | A real sync is large because AIPe is fast moving (30 open issues, dozens of branches, frequent releases) and breaks an AIPEx assumption silently | contract check 5.6 item 3; sync on tags only; `UPSTREAM.md` compat line |
| R2 | Rewriting history changes every AIPEx SHA, breaking links in specs, reviews and agentistics task notes | tag and bundle (4.2); no rewrite before step 4; keep the old repo (step 10 renames, never deletes) |
| R3 | The fork's CI publishes a release or binaries under AIPe's identity (`release.yml`, domain `openvibes.tech`) | the guard of 3.3 item 1 is the first change, before any push to `main`; secrets of the fork contain no release credentials |
| R4 | A marketplace in a subfolder is unsupported by the plugin loader | step 2 tests it first; fallback in 3.1 |
| R5 | 27 branches and 26 worktrees point at the old history | step 4 is a precondition of step 8 |
| R6 | Naming confusion between the `.aipe/` policy folder and the AIPe upstream repository | 2.1 table; open question 3 |
| R7 | Two stacks drift: AIPe's TypeScript module later implements something AIPEx also implements in Node (for example `status`, `runtime gc`), so users get two commands | decide per item whether AIPEx removes its own once AIPe's lands, as a normal spec change; record in `UPSTREAM.md` |
| R8 | License text diverges or a notice is lost during merges | root `LICENSE` is never edited (3.3); a test checks both license files and `NOTICE` exist (10, A7) |
| R9 | The upstream maintainer does not want the fork's contributions or the fork's name | 7.3 step 1 asks first; the fork keeps working without contributions |
| R10 | AIPe's `dev` and `main` ruleset or process changes | step 1 and each sync re-read CONTRIBUTING.md and RELEASING.md |
| R11 | A public fork is created before the owner is ready (visible to AIPe's owner) | step 7 requires an explicit yes; it can start private on the owner's account if GitHub allows (open question 2) |

## 10. Acceptance criteria

Each is a test or a command with a recorded result, run in a temporary HOME and a throwaway clone.

- **A1** `git merge-base upstream/main main` returns a commit; `git log --format=%an` over `main` still lists both authors; the AIPEx commit count is at least 50.
- **A2** `git diff upstream/main main --stat` outside `aipex/`, `NOTICE`, `UPSTREAM.md`, `.github/README.md` and `aipex-*` workflows shows only the 3.3 edits, each listed in `UPSTREAM.md`.
- **A3** `npm test` from `aipex/` passes on Node 18 and current.
- **A4** AIPe's gate (5.6 item 1) passes on the fork's `main`.
- **A5** The commit named in `UPSTREAM.md` is an ancestor of `main`.
- **A6** The contract check passes at the synced commit and fails on a synthetic upstream that renames a skill folder to an AIPEx skill name.
- **A7** `LICENSE`, `aipex/LICENSE` and `NOTICE` exist and name both copyright holders; the root `LICENSE` is byte-identical to upstream.
- **A8** Installing AIPEx next to a stub AIPe in a temporary HOME leaves every AIPe file unchanged (6.3).
- **A9** `git push upstream` fails (5.1).
- **A10** The release job in the fork's workflows does not run when `github.repository` is not AIPe's (3.3 item 1).
- **A11** A sync PR dry run against the next AIPe tag has no conflict outside `UPSTREAM.md`.
- **A12** The privacy search of 7.4 over a sample contribution diff finds nothing.

## 11. Open questions

1. **Marketplace in a subfolder.** Does `plugin marketplace add` accept it, or must the marketplace be at the root? Proposed: test (step 2); fallback in 3.1.
2. **Fork name and the old repository.** A real GitHub fork must be created from `blpsoares/aipe`; the existing `luiz-filipe-perez/aipex` is not a fork and cannot be converted. Options: (a) fork as `luiz-filipe-perez/aipex-fork`, make it the main repository later and archive the old one; (b) rename the old to `aipex-legacy` and name the fork `aipex`; (c) keep the old repository, add `upstream` remote only (alternative B of 3.1; no GitHub PRs to AIPe from this repo). Proposed: (b) after step 6 succeeds. **Resolved 2026-12-03:** the owner deleted the old repository (backup kept offline) and the fork `aipex-fork` was renamed to `luiz-filipe-perez/aipex`. Also: can the fork start private, or does the owner want it public from the start?
3. **Rename the 026 term?** Proposed: in 026 and `specs/README.md`, call `.aipe/` the "policy folder" so "upstream" means only the Git remote. A small text change in a later PR.
4. **Branches and worktrees (R5).** Which of the 27 branches are landed first? Proposed: the owner and lead list them; everything `phase3/*` already merged is simply deleted; `specs/*` drafts are landed before the rewrite.
5. **Cited paths in specs.** Rewrite `aipex/scripts/...` to `aipex/scripts/...` in all specs, or only state the base at the top? Proposed: state the base only.
6. **Sync target.** `main` (released tags) as proposed, or also `dev` for early compatibility signals? Proposed: tags only; `dev` is fetched for contributions.
7. **Which AIPEx pieces to offer back, and when** (7.2). Proposed: start with one small, generic item (the proportional-checks method text or a test helper), after a first real sync succeeds.
8. **How to approach the maintainer.** Issue first, or a direct message? Is the maintainer aware of the fork? Proposed: the owner sends a short message before step 7, because creating a fork notifies the AIPe repository's owner and the owner's decision "AIPe may adopt things from AIPEx" is only real if the maintainer agrees.
9. **Version policy.** AIPEx keeps its own semver in `aipex/.claude-plugin/plugin.json` (currently 0.1.0 and a hidden prerelease 0.2.0, [RELEASE-0.2.0-GATES](RELEASE-0.2.0-GATES.md)). Proposed: independent, with the compat line of 5.5; no attempt to follow AIPe's number.
10. **Release path for AIPEx** once AIPe's release workflow is neutralized: tags and a GitHub Release by hand from `aipex/`, or an `aipex-release.yml`? Proposed: by hand until the owner decides the hidden prerelease is public.

## 12. Owner decisions (2026-11-26, from the final review)

All 43 reviewed items approved; 2 with caveats (below). Answers to section 11:

1. **Marketplace in a subfolder:** AIPe's root has `.claude-plugin/plugin.json` and no `marketplace.json`, so the fork adds a root `.claude-plugin/marketplace.json` (a new file, no upstream conflict) whose plugin `source` is the relative path `./aipex`. Proof done 2026-11-26 (Claude Code 2.1.332, local folder source, see `qa-reports/TESTE-MARKETPLACE-SUBPASTA.md`): `marketplace add` and `plugin install` accept `source: "./aipex"` even with another `plugin.json` at the root. Not yet exercised: a clone over GitHub. **Feito em 2026-12-09:** the root `.claude-plugin/marketplace.json` exists (`name: "aipex"`, one plugin `aipex`, `source: "./aipex"`, owner as in `aipex/.claude-plugin/marketplace.json`); `.claude-plugin/plugin.json` (`aipe`) is untouched; proved with Claude Code 2.1.340 in a throwaway HOME: `plugin marketplace add <this checkout>` then `plugin install aipex@aipex --scope user` both succeed. The GitHub clone itself is proved once the branch is pushed to the public repository (the installer pins `luiz-filipe-perez/aipex#<tag>`).
2. **Name:** option (a): fork with a new name, make it the main repository later, archive the old one. Replaces the earlier proposal (b).
3. **Policy folder term in 026:** approved.
4. **Branches:** everything is done in the fork, starting at its v0; no branch is landed before.
5. **Cited paths:** rewrite all specs (`aipex/scripts/...` becomes `aipex/scripts/...`). Replaces the earlier proposal.
6. **Sync target:** tags only (recommended: stable signal, `dev` is only fetched for contributions).
7. **Offer back:** one small generic item first (proportional-checks method text or a test helper) after the first real sync succeeds (recommended).
8. **Maintainer:** the owner sends a short personal message before the fork becomes public, then an issue before the first PR (recommended; the fork stays unpublished until the owner says so).
9. **Version policy:** own semver.
10. **Release path:** by hand (tag and GitHub Release from `aipex/`) until the owner makes the prerelease public (recommended).

Owner's standing constraint: the fork is created only when the owner says so; not private-first, no repository is created before that.

### 12.1 Caveats to handle

- **README:** the owner asked whether AIPEx can be downloaded without AIPe. Today it is an add-on that works without `.aipe/` (optional upstream folder, 026) but is documented as installed on top of AIPe. Action: document a standalone install path and state in the README what AIPe adds when present.
- **Spec 023 (Cortex):** amendment wanted. Leaders may use Cortex, not only the manager. When a manager exists, a leader asks the manager for authorization every time; with no manager, the decision is the user's, or the leader's own in autonomous mode. Compare CX3/CX4, which already let leaders call and ask the manager only beyond one live Cortex. Action: amend 023 (CX3, CX4).

### 12.2 Done on the fork (2026-12-01)

- History imported under `aipex/` with the local path removed (replaced by a placeholder), merged without conflict; `release.yml` and `dependabot.yml` neutralized (3.3 item 1); `main` fast-forwarded on the owner's yes.
- Cited paths rewritten to `aipex/...` (item 5); `UPSTREAM.md`, `.github/README.md` and `aipex-ci.yml` added; README wording updated (12.1): AIPEx documents a standalone install and what AIPe adds.
- Still open: the contract check of 5.6 item 3, the first real sync, the old repository rename.
