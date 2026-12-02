# Spec 026: `aipex sync-upstream`

Status: implemented (2026-11-25; `aipex/scripts/lib/upstream-render.mjs`, `aipex/scripts/sync-upstream.mjs`, `aipex/tests/sync-upstream.test.mjs`). Lead decision (D7): approved AIPEx vocabulary, default+workspace (`--include-user` opt-in), and single `sync.diff`. Scope: the read-only command that renders AIPEx's effective model and execution choices as two proposed policy files plus a unified diff against the optional upstream files in `.aipe/`. No code in this spec.
Related: [010](010-router.md) §3.3, §3.4, §3.6 (kinds, catalog, presets), [012](012-config-management.md) §2.1, §2.2 (envelope, exit codes), [015](015-state-paths-migration.md) §3.1, §3.3, §3.6 (the one-paragraph origin of this command), [016](016-effective-config.md) §3.1, §3.2 (effective object), [009](009-workspace-and-i18n.md) §2 (workspace marker).

`.aipe/` is a generic, optional upstream folder: AIPEx reads from it and never writes to it. This spec names no organization, product or private path, and nothing here depends on who owns the upstream folder.

## Index

1. [Problem](#1-problem)
2. [Principles](#2-principles)
3. [Contract](#3-contract)
4. [Limits](#4-limits)
5. [Acceptance criteria](#5-acceptance-criteria)
6. [Test plan](#6-test-plan)
7. [Open questions](#7-open-questions)
8. [Changes required elsewhere](#8-changes-required-elsewhere)

## 1. Problem

Spec 015 §3.6 gives the command one paragraph: it writes `.aipex/upstream/model-policy.proposed.yaml` and `execution-policy.proposed.yaml` plus a diff against the files in `.aipe/`. Specs 010 and 023 point to it as the way a choice made in AIPEx reaches the upstream policy without AIPEx writing there (010 §Out of scope; 023 §3.9). Nothing says what goes into the two files, where each field comes from, what the diff looks like, or what the command does when `.aipe/` is absent. Without that, two implementers would emit different files from the same configuration, and a person reviewing the diff could not tell a real change from noise.

What exists today: the path is reserved (`aipex/scripts/lib/paths.mjs:15`, `upstreamDir` at `paths.mjs:57`), the write guard refuses `.aipe/` and accepts the `upstream/` folder (`aipex/tests/paths.test.mjs:120-126`), and a static test forbids naming the upstream policy files in code (`aipex/tests/paths.test.mjs:163`). No command, no library and no test of the output exists. The repository holds no sample of the upstream policy files, so their field names are not known here and are not guessed.

## 2. Principles

1. **Propose, never apply.** The command writes only under `<ws>/.aipex/upstream/`. A human, or the upstream's own tooling, applies the proposal. `.aipe/` is opened for reading only, and only the two policy files in it (015 §3.3, D1).
2. **Deterministic.** The same effective configuration and catalog give byte-identical files, in any order of keys, on any day, on any machine. No timestamp, no path, no host, no random id enters the output.
3. **AIPEx's own vocabulary.** The proposed files use the names of the effective object (016 §3.2) and the catalog (010 §3.4). AIPEx does not translate into an upstream format it has never seen. The diff shows the textual distance between the two files; a reader decides what to port.
4. **No personal fact leaves.** Accounts, billing, plans, capacity, contacts, manual caps, commands, language and secrets are never written, whatever layer they came from (016 §3.2, "Absent on purpose").
5. **Temporary is not policy.** A session-layer value or an active override never enters a proposal.
6. **Optional upstream.** With no `.aipe/` the command still works and says so; it never fails because the upstream is absent.

## 3. Contract

### 3.1 Command

`aipex sync-upstream [--workspace <dir>] [--include-user] [--dry-run] [--json] [--lang en|pt]`

| Flag | Effect |
|---|---|
| `--workspace <dir>` | the folder whose `.aipex/` receives the output; without it the workspace is found as everywhere else (`aipex/scripts/lib/common-workspace.mjs:22-35`) |
| `--include-user` | explicitly include user-layer policy values; without it only default and workspace policy layers are rendered (3.2) |
| `--dry-run` | nothing is written; the diff goes to stdout |
| `--json` | the 012 §2.1 envelope, `command: "sync-upstream"` |

The target folder must already hold `.aipex/` (installed and at layout 1). The command never creates `.aipex/`. A folder with `.aipex/` and no `.aipe/` is a valid target when named with `--workspace` (3.6).

### 3.2 Inputs

| Input | Source | Note |
|---|---|---|
| proposal configuration | default plus workspace policy layers; add the user policy layer only with `--include-user` | the validated `aipex/effective/1` policy projection: presets, tighten-only rules and gate refs are resolved, but user and session values are absent by default |
| catalog | `loadCatalog({ env })` (`aipex/scripts/lib/catalog.mjs:47`) | the frozen merged catalog; its `hash` (`catalog.mjs:44-51`) is an input fingerprint |
| the two upstream files | the files `model-policy.yaml` and `execution-policy.yaml` in the workspace's `.aipe/` folder, read as bytes | only for the diff (3.5); their content is never parsed |

The default is privacy-preserving: only default and workspace policy layers enter the proposal. A person must pass `--include-user` to include user-layer policy values; even then account profiles and every field excluded by principle 4 remain absent. Session values and active overrides never enter. `now`, the clock and the environment do not reach rendering: only the two objects above do (principle 2). The paths are built from `aipeDir(ws)` and a file name, so no source file spells the upstream policy path (`aipex/tests/paths.test.mjs:163`).

### 3.3 Proposed files

Both live in `<ws>/.aipex/upstream/` (015 §3.1, git-ignored). Both start with the same three comment lines and then one YAML document:

```yaml
# aipex sync-upstream: proposal, not applied. Generated; do not edit.
# schema: aipex/upstream-model-policy/1
# inputs: sha256:<64 hex>
```

`inputs` is `sha256(canonical JSON of {projection: <the policy values actually rendered into this file, after the layer selection of this spec: default and workspace layers, plus the user layer only with `--include-user`>, catalog: catalog.hash, file: <schema id>})`. It never hashes the full `effective.fingerprint`, which also covers user and session values (016 §3.2); so a session value or an override that is not rendered cannot change `inputs` (U9).

**`model-policy.proposed.yaml`**, schema `aipex/upstream-model-policy/1`: which model serves which kind of work.

| Key | Mapped from | Rule |
|---|---|---|
| `profile` | `policy.profile` | scalar |
| `preset` | `preset` | scalar, display only |
| `kinds.<kind>.class`, `.effort` | the kind table (010 §3.3, `aipex/scripts/lib/route-core.mjs:28`) with `policy.kinds.<kind>` (016 §3.2) applied over it | one entry per routed kind; `lead` is not routed (010 §2 principle 7) and is omitted |
| `harnesses.prefer.<group>` | `policy.harnesses.prefer` | lists keep their order, which is meaningful |
| `harnesses.disabled` | `policy.harnesses.disabled` | sorted |
| `neverUse` | `policy.neverUse` | gate refs as written, sorted |
| `mix.<harness>` | `policy.mix` | `targets`, `tolerance`, `window`, `measure` |
| `rungs[]` | catalog `rungs` that are not `retired` | `id`, `harness`, `model` (string or `null`), `family`, `class`, `capability`, `efforts`, `bucket`; sorted by `id`; a rung with `model: null` is written with `null`, not skipped, so the gap is visible |

Prices, `costIndex` and `agents` are not written: prices are dated facts owned by the catalog (017 §3.8), and a proposal fixed to one date would age silently.

**`execution-policy.proposed.yaml`**, schema `aipex/upstream-execution-policy/1`: how work is run and when it must stop.

| Key | Mapped from | Rule |
|---|---|---|
| `permissiveness` | `policy.permissiveness` | the per-billing map of integers; billing kinds are generic words, no account is named |
| `caps.parallel` | `policy.caps.parallel` | `max`, `withBrowser` |
| `brakes[]` | `policy.brakes` | order kept (it is evaluated in order); each brake as `window`, `reserveUnits`, `action`, `maxFronts` where present |
| `qa` | `policy.qa` | `differentModel`, `preferDifferentHarness`, `depth` |
| `escalation` | `policy.escalation` | `afterFailures`, `maxStepsUp`, `preferCrossHarness` |
| `gates` | `policy.gates` | `human`, `reason`, `notify`, each a sorted list of gate refs |
| `leadership` | `policy.leadership` | `mode`, `harness`, `harnesses`: ids only |

Never written, in either file: `accounts`, `approvals`, `limits`, `agentistics`, `hints`, `cortex`, `overrides`, `preferences`, `provenance`, `warnings`, `policy.caps.spend`, `policy.learning`. The first group is personal or session-local (principle 4); `cortex` and `learning` have their own specs and their own proposal path, if any, is theirs (023 §3.9).

**Encoding.** A fixed YAML subset, so no library is needed and the output is the same everywhere: UTF-8, LF, no BOM, a final newline, two-space indent, block style only. Mapping keys are sorted by code unit, except inside `brakes[]` and the lists named "order kept", where the sequence is the data. Strings are always double-quoted with JSON escaping; numbers, `true`, `false` and `null` are bare; an empty list is `[]` and an empty map `{}`. No anchors, no tags, no multi-line scalars. Every value in the subset is also valid JSON, so the document converts to the source objects without loss.

### 3.4 Idempotency and writes

Each file is written with the guarded atomic writer and `assertWritable` (`aipex/scripts/lib/paths.mjs:113`, `aipex/scripts/lib/safe-fs.mjs:10`). A file whose bytes already equal the output is not rewritten, so its modification time does not move. Both files are always produced, even when one has no entries (it then carries its header and empty maps). A second run with unchanged inputs writes nothing and reports `changed: false`.

### 3.5 The diff

`<ws>/.aipex/upstream/sync.diff` holds one unified diff per upstream file, model policy first, concatenated:

```
--- upstream/model-policy.yaml
+++ proposed/model-policy.yaml
@@ -a,b +c,d @@
```

Rules: three lines of context; the header labels are the fixed words `upstream/` and `proposed/` plus the policy file name (no real path, so the diff reads the same on every machine); no timestamps in the headers; LF; computed by a built-in line diff, never by an external `diff` binary (it would not be the same on every machine). The comparison is of bytes as lines. AIPEx does not parse the upstream file, so a difference of format shows as a difference of lines; that is the stated cost of principle 3, and 7 Q1 asks whether to remove it. An upstream file that is absent is diffed as empty, with `--- /dev/null` as its first header. Two equal files give an empty diff section, and when both are equal `sync.diff` is a zero-length file. `sync.diff` is rewritten on every real run, under the same rule as 3.4 (not rewritten if equal), and removed from nothing else.

### 3.6 When `.aipe/` does not exist

AIPEx works alone, so absence is not an error.

1. No `.aipe/` folder at all: both upstream files are "absent"; the proposals are written; the diff is two all-added files; exit 0; `data.upstream` is `"absent"` for each file and a warning `UPSTREAM_ABSENT` (info) is listed.
2. `.aipe/` exists but one policy file does not: that file alone is "absent".
3. Before any upstream read, the command resolves the real workspace root, `.aipe/`, and every existing ancestor of each named policy file (the folder and that file). Every resolved path must stay inside the real workspace root; a missing named policy file is still absent, but a link or ancestor whose real path leaves the workspace is unreadable. Permissions, a directory in place of a file, or any such escape exits 3 with `UPSTREAM_UNREADABLE`, and writes nothing. It never trusts lexical containment alone.
4. Without `--workspace` and with no `.aipe/` found by the usual search, there is no folder to write into: exit 2 with a message that names `--workspace`. With `--workspace` pointing at a folder that has no `.aipex/`: exit 2, `NO_STATE_DIR`, the message naming `aipex` (no command, which installs) or `aipex migrate`.

### 3.7 Output and envelope

Human output (stderr and stdout as in 012 §2): one line per file (`written`, `unchanged` or `would write`), one line for the diff (`N changed lines`, `no differences` or `upstream absent`), then the workspace-relative paths. With `--dry-run` the diff text follows on stdout.

`--json` returns the 012 §2.1 envelope with `command: "sync-upstream"`, `schemaVersion: 1`, `needsApproval: null`, and:

```json
{
  "inputs": "sha256:…",
  "dryRun": false,
  "files": [
    { "name": "model-policy", "proposed": ".aipex/upstream/model-policy.proposed.yaml", "upstream": "present", "written": true, "changed": true, "diffLines": 18 },
    { "name": "execution-policy", "proposed": ".aipex/upstream/execution-policy.proposed.yaml", "upstream": "absent", "written": true, "changed": true, "diffLines": 24 }
  ],
  "diff": ".aipex/upstream/sync.diff",
  "inSync": false
}
```

`upstream` is `present`, `absent` or `unreadable`; `inSync` is true only when both upstream files are present and the diff is empty. `written` is false under `--dry-run` and for a file left untouched by 3.4. Errors use the 012 shape `{id, key, message_en, message_pt, hint}`; warnings `{id, message}`. The command's messages go through the en/pt catalog (012 §7.2).

### 3.8 Exit codes (012 §2.2)

| Code | When |
|---|---|
| 0 | proposals written, unchanged, or `--dry-run`; also upstream absent |
| 1 | unexpected error |
| 2 | usage error, no folder to write into, no `.aipex/` (`NO_STATE_DIR`) |
| 3 | the effective configuration or the catalog fails validation (the errors are listed), or an upstream file is unreadable (3.6) |
| 7 | the write guard refuses a target (for example `.aipex/` is a link into `.aipe/`) |
| 8 | the layout needs `aipex migrate` first (015 §4) |

Exits 4, 5, 6, 9, 10, 11, 12 and 13 are not used: the command asks no approval, changes no key and never routes.

## 4. Limits

- Writes only the three files of 3.3 and 3.5, all under `<ws>/.aipex/upstream/`. Never `.aipe/`, never a user-tree file, never the journal or the manifest.
- Reads only the two policy files in `.aipe/`. It does not read `brain.yaml`, personas or the folder listing.
- No network, no background job, no scheduled run, no hook. It runs only when someone invokes it.
- Not a merge tool: it never edits the upstream file, never produces a patch meant for `patch(1)` to apply on its own, and does not detect conflicts. The diff is for reading.
- A proposal is as stale as its `inputs` line. `aipex doctor` does not check it; a person re-runs the command.

## 5. Acceptance criteria

- U1. Two runs with unchanged inputs produce byte-identical files; the second run reports `changed: false` and leaves the modification times unchanged.
- U2. The output does not depend on the time, the environment, the working directory, the key order of the source files or the host: runs under a different `AIPEX_NOW`, `TZ` and key order are byte-equal.
- U3. A change of one effective policy value changes the `inputs` line and exactly the lines that carry that value.
- U4. With no `.aipe/` and `--workspace` naming a folder with `.aipex/`: exit 0, both files written, diff headers start with `--- /dev/null`, warning `UPSTREAM_ABSENT`.
- U5. With `.aipe/` present, `.aipe/` is byte-unchanged after the run, in a normal run, a `--dry-run` and a failing run (a hash of the folder before and after).
- U6. `--dry-run` writes nothing under `.aipex/` and prints the same diff the real run would write.
- U7. No account id, label, billing kind of an account, plan, capacity, contact, manual cap, command, language, secret or session override appears in either file (a fixture with distinctive values for each, searched for in the output).
- U8. A rung with `model: null` is written with `null`; a `retired` rung is not written; no price appears.
- U9. A session-layer value or an active override of a proposed key does not change the output.
- U10. An invalid effective configuration exits 3 with the errors in the envelope and writes nothing.
- U11. An unreadable upstream file, `.aipe/` itself, or any existing ancestor of a named upstream file whose real path leaves the real workspace exits 3 `UPSTREAM_UNREADABLE` and writes nothing.
- U12. `.aipex/` as a link into `.aipe/` exits 7 and `.aipe/` is untouched.
- U13. A folder with no `.aipex/` exits 2 `NO_STATE_DIR`; a layout 0 workspace exits 8.
- U14. The JSON envelope has the 012 §2.1 keys and the `data` shape of 3.7 in every outcome above, and the human output is in the chosen language.
- U15. The output uses the encoding of 3.3 (LF, no BOM, quoted strings, sorted keys) and a small reader for that subset gives back the objects the writer was given.
- U16. A static check: no source file names the two upstream policy files as a literal path (`aipex/tests/paths.test.mjs:163` keeps holding).

## 6. Test plan

New `aipex/tests/sync-upstream.test.mjs`, in a temporary `AIPEX_HOME` and temporary workspaces; invented harness and model names only (`h-a`, `model-a`). One case per U1 to U16. The renderer is a pure function `(proposalConfig, catalog) → { model, execution }` tested without files (U2, U3, U7 to U9, U15); the CLI cases cover files, diff and exits. U5 hashes the whole `.aipe/` tree before and after. U7 uses a fixture whose accounts, plan, contact and override values are unique strings, and asserts the output contains none of them and that it found files first. A fixture changes only a user policy value: output is unchanged by default and changes only with `--include-user`. A symlink test makes `.aipe/` itself, then a parent of a named policy file, resolve outside the temporary workspace; both exit 3 `UPSTREAM_UNREADABLE`, write nothing, and leave the external target unchanged. Mutation checks, in a scratch copy: writing the clock into the header fails U1 and U2; letting `accounts` through fails U7; reading the session layer fails U9; accepting the escaped symlink fails U11; opening `.aipe/` for writing fails U5. The suite runs under `node --test` on Node 24 and 18 with the rest of `aipex/tests/`.

## 7. Open questions

1. **Match the upstream's own format?** Proposed: not in v1 (principle 3). The repository holds no sample of those files. When the upstream owner publishes a field list, a later version of this spec adds a mapping table and the diff becomes meaningful field by field; until then the diff is a line diff and is labelled as such. Owner may prefer to wait for the format before building anything.
2. **Whole effective object, or only what the workspace and shared layers set?** Proposed: default and workspace policy layers only, because a proposal is likely to be shared and a personal preference must not leak. `--include-user` is the explicit opt-in for user policy values; session and active override values remain excluded. Owner may override.
3. **One diff file or one per policy file?** Proposed: one `sync.diff`, model first. Cheap to change.
4. **Should `doctor` nudge when the proposal is older than the inputs?** Proposed: no. It would need a read of the effective object plus a hash on every doctor run for a file nobody may use.
5. **Should the command accept `--out <dir>`?** Proposed: no; one fixed location is what the write guard and 015 §3.1 name.
6. **Are `policy.caps.spend` and `policy.learning` worth proposing later?** Proposed: not now. Spend caps name harnesses that carry accounts; learning is router state (016 §3.2).

## 8. Changes required elsewhere

Document half (this spec's own commit):

| File | Change |
|---|---|
| `specs/README.md` | add the row for 026 (`draft, awaiting owner approval`) |
| `specs/015-state-paths-migration.md` §3.6 | one line: the contract of the command is in [026](026-sync-upstream.md) |

Code half (to add to `PHASE2-CODE-CHANGES.md` as a later slice once approved; not before):

| File | Change |
|---|---|
| `aipex/scripts/lib/config-core.mjs` | add a proposal-config builder: default + workspace policy by default, user policy only with explicit `--include-user`; always exclude session and active overrides |
| new `aipex/scripts/lib/upstream-render.mjs` | the pure renderer, the YAML subset writer and the line diff |
| new `aipex/scripts/sync-upstream.mjs` | the command, flags, envelope and exits of section 3 |
| `aipex/install.mjs` | dispatch `sync-upstream` like the other `aipex` subcommands |
| `aipex/scripts/lib/config-i18n.mjs` | messages `UPSTREAM_ABSENT`, `UPSTREAM_UNREADABLE`, `NO_STATE_DIR` in en and pt |
| new `aipex/tests/sync-upstream.test.mjs` | U1 to U16 |
