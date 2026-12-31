Português: [README.pt-BR.md](README.pt-BR.md)

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg"><img src="assets/logo.svg" alt="AIPEx" height="56"></picture></p>

# AIPEx (AIPE eXtended)

AIPEx is a derivative of [AIPe](https://github.com/blpsoares/aipe) (AI Product Engineer) and lives in the fork that carries AIPe's own tree at its root (see [UPSTREAM.md](../UPSTREAM.md)). It installs as an add-on and survives `aipe upgrade`.
AIPe is optional: AIPEx also installs and runs on its own. Without AIPe it simply has no `.aipe/` policy folder to read; with AIPe present, it reads that folder and never writes to it. What AIPe adds when present: workspace onboarding, journeys, per-repo specialists, the dashboard and web console.

> Status: version 1.0.

## Ownership

This is a personal open source project by Luiz Filipe Perez, MIT licensed from
its first commit. It is not owned by, nor affiliated with, any employer, even
when used inside an employer's workspace. No client data, company repository
name or internal detail belongs in this repository.

## Origin and authorship

AIPEx is a derivative work built on top of [AIPe](https://github.com/blpsoares/aipe),
created by Bryan (blpsoares) and released under the MIT license. AIPe remains the
official base. AIPEx adds the router, token budget, Cortex, leadership handoff and the
other pieces listed in `specs/`, written by Luiz Filipe Perez. Authorship is shared:
see [NOTICE](NOTICE) and [LICENSE](LICENSE). AIPEx is MIT licensed, the same license as
AIPe, so that either project can adopt the other's improvements.

## Languages

English is the base. CLI messages and the getting-started guides are also in Spanish and Brazilian
Portuguese, and this README in Portuguese ([spec 043](specs/043-three-languages.md)). The language comes
from `--lang en|es|pt`, `AIPEX_LANG` or your terminal locale. Specs and method documents are not translated.

Documentation entry points: [AGENTS.md](AGENTS.md) and [specs/README.md](specs/README.md).

## Install

**First time?** Follow [Getting started](docs/GETTING-STARTED.md) (Español: [primeros pasos](docs/PRIMEROS-PASOS.md); Português: [guia](docs/GUIA-INICIO.md)).

No `aipex` on your PATH? The installer adds one only with `--install` (below). Run `node <folder>/install.mjs --help` for the command list and the exact line to run or alias (`aipex --help` once aliased). Checks before a release: `aipex release-check`.

Requires Node 18 or newer. Tested on Linux. macOS should work but has not been tested. Windows: the test suite passes on Windows; a few features are not available there (see the [1.0.0 notes](CHANGELOG.md)).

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


**Stable channel (recommended for daily use): a tagged release.** `main` is development; a release is what was tested, including the update from the one before it. Install or update to the newest release with one command (needs `git`):

```
node aipex/install.mjs --ref latest --workspace /path/to/your/workspace --harness claude,codex,gemini
```

`--ref aipex-v1.0.0` installs that exact release. Before it writes anything over an existing install it copies your state to `~/.aipex/backups/<date-time>-from-<version>/` (three kept). To go back: `node aipex/install.mjs --rollback` (add `--dry-run` to preview, `--with-state` to also restore the saved state). A second `--rollback --with-state` restores that backup again; the state as it was before the rollback stays in the `-rollback-from-` folder next to it in `backups/` (copy files back by hand if you need them). `aipex --version` says which version and release you run. Spec [044](specs/044-safe-updates.md).

Add `--install` to also put an `aipex` command in `~/.local/bin` (it prints `PATH: ok` or the one line to add; it never edits your shell profile). `--uninstall` removes it (see below for when other assistants still use it).
Options: `--dry-run` (write nothing), `--uninstall` (remove only what was added),
`--uninstall --purge` (see below), `--lang en|es|pt`, `--scope user|project`,
`--workspace <dir>`, `--harness claude,codex,gemini` (default `claude`; `--harness auto` picks every harness
whose CLI is on `PATH` or whose `~/.<name>` or workspace `.<name>` folder exists, prints why, and
stops with exit code 2 when it finds none).
An unknown option stops the installer with exit code 2. Codex and Antigravity read
`AGENTS.md` (`--harness codex`); Gemini CLI reads `GEMINI.md` (`--harness gemini`).
**Alpha:** Cursor, Copilot and Kimi (`--harness cursor|copilot|kimi`, `aipex package cursor|copilot`) are untested on real installs and have no usage meter; the installer says so. Claude, Codex and Gemini are the tested ones.
Re-running is safe: managed blocks (`<!-- aipex:begin -->` ... `<!-- aipex:end -->`) are
replaced, never duplicated, an existing git hook is added to, never overwritten, and a
second run changes no file.

Uninstall:

- `--uninstall` removes the managed blocks, the git-hook block and this version's
  `~/.aipex/runtime/<version>/` (only the files its manifest lists). It keeps `.aipex/`
  and the rest of `~/.aipex/`, and says that `config.json` was kept.
- `--uninstall --harness <h>` removes only what is that assistant's. The `aipex` command, the runtime and the pre-commit guard stay while another assistant (the Claude Code plugin counts) still uses them; `--keep-shared` keeps them regardless.
- `--uninstall --purge` also removes the files listed in `.aipex/manifest.json` whose
  hash still matches what the installer wrote (an unmodified `config.json` included),
  then the manifest and the folders left empty. An edited file is kept and reported;
  `journal.jsonl`, `accounts.json` and anything the manifest does not list are never removed.

### Layout migration

`aipex migrate` (or `node install.mjs migrate`) moves a workspace and the user folder to
layout 1 (`specs/015-state-paths-migration.md`). The installer runs it too. A phase-1
workspace only gains `layout.json` and `.aipex/.gitignore`. State left by older designs
inside AIPe's folder is copied, never moved, and the AIPe folder stays byte-identical.

| Flag | Effect |
|---|---|
| `--dry-run` | print the plan, write nothing |
| `--layer workspace\|user` | migrate one tree only |
| `--rollback <id>` | undo a run; files edited since are kept and reported |
| `--remove-legacy --yes` | delete the old legacy folders after a clean migration |
| `--workspace <dir>`, `--lang en\|es\|pt` | as for the installer |

Exit codes: 0 done or nothing to do, 2 usage, 3 conflict (the target is kept, both
hashes reported) or a layout newer than this version, 5 `--remove-legacy` without
`--yes`, 8 not migrated yet, 9 another migration holds the lock.

### Rename an `aipe-*` folder to `aipex-*`

If your work folder is called `aipe-<name>` and you want `aipex-<name>` (spec [045](specs/045-adopt-folder.md)), run `aipex adopt <folder> --dry-run` first: it lists, writing nothing, the move, the git worktrees outside the folder, the assistant history folders and settings keys, mentions of the old path and any process still inside. Then `aipex adopt <folder>` renames it, leaves a link at the old path (so scripts keep working), repairs the worktrees, renames the history and writes a record; `aipex adopt --undo <record>` puts everything back. Close your sessions in that folder first. The installer only suggests this; it never does it. The folder's `.aipe/` is not touched.

### Effective configuration

Change it after setup (`specs/012-config-management.md`): `aipex config set <key> <value>` (`--dry-run`,
`--layer workspace`, `--expires 2h`), `aipex explain <key>`, `aipex history`, `aipex undo`,
`aipex profile list|use|diff|create`, `aipex export`, `aipex overrides list|cancel|extend`, or ask in plain words
(skill `config-chat`). A change that raises spend or permissiveness needs your yes at a terminal. Also `config get|unset|validate|migrate`,
`import`, `reset [--all-state]` and `doctor --fix-safe`. Not built, by decision: `config edit` and the editor in `profile create`.

`aipex config show --effective [--json]` (or `node install.mjs config show --effective`)
prints the configuration every AIPEx command and the router read
(`specs/016-effective-config.md`): the preset defaults, then your `~/.aipex/` files, then
the workspace `.aipex/` files (which may only tighten risky values), then `AIPEX_*`
variables and active temporary overrides. Each key shows the layer it came from.
`--json` returns `{ ok, command, data, warnings, errors, needsApproval, schemaVersion }`
with the object of `schemas/effective.schema.json` as `data`. How an account is paid is
taken only from your own answer in `~/.aipex/accounts.json` (otherwise `unknown`); a plan's
size comes from `capacityUnits` in `~/.aipex/plans.json`. Exit codes: 0 ok, 2 usage,
3 a file or value is invalid (nothing is built). `--workspace <dir>`, `--lang en|es|pt` as above.

### Usage limits

`aipex limits [--harness h] [--account a] [--no-probe] [--json]` prints one line per account, for
example `team plan codex: 38% left in 5h = 1.9 of 5 units (agentistics, 7 min ago) · clear`
(`specs/017-usage-limits.md`). A reading comes from one source, in a fixed order: Agentistics,
a reader command you declared in `~/.aipex/config.json` (`limits.cli.<harness>.command`, run
without a shell, 5 s, skipped by `--no-probe`; it prints one plan-limits budget as JSON), a
reading you typed, then the ledger. Old readings only tighten the answer; a window that already
reset is dropped. Brakes count capacity, not only percent: 0.30 of a base plan left slows work and
0.15 left runs it at the minimum shape (one front, one class down), so a 5-unit plan brakes at 94% and 97%,
never above 99%. AIPEx decelerates near a ceiling and never stops on its own (owner decision 2026-11-25).
`aipex limits ingest --origin agentistics|cli [-|file]` stores readings (bad input exits 3 and
stores nothing), `aipex limits set <account> --window 5h --used 45 [--reset <time>]` stores one you
read yourself, `aipex limits clear <account> [--origin o]` removes them. State is only
`~/.aipex/state/limits.json`, with hashed account ids. Plan size and billing come from your own
answers, never from a reading. `aipex doctor [--json]` reports `LIMITS_STALE`, `ACCOUNT_UNMAPPED`,
`PRICE_INVERSION_AHEAD` and `CAPACITY_UNKNOWN` (exit 4 on a warning; right after `init`, with no reading yet, `LIMITS_STALE` and `CAPACITY_UNKNOWN` are info only).

### Project adjustments

`aipex adjust add|list|show|edit|pause|resume|remove|promote|approve` keeps short, visible project habits ("use pnpm") in `.aipex/adjustments.local.md` (yours, git-ignored) or `.aipex/adjustments.md` (team, every write needs a human yes). Only a rule of a closed `--kind` (`tone|format|language|naming|commit-style|docs-style|package-manager`) in plain words is saved without a yes; any other free text needs one. Active rules reach the session as `id: rule` lines (at most 15, 1,000 characters), and only after your own approval is in your user journal: a team item shows "awaiting your yes" until `aipex adjust approve <id>`. Every change is journaled; a rule that is a command, a secret, a config key or a silent check-off is refused. The `adjust-chat` skill drives it from conversation. Spec 013.

### Model router

`aipex route --kind <k> [--signals s,s] [--harness h] [--reason "<text>"] [--dry-run] [--json]` picks harness,
account, model and effort for one worker (`specs/010-router.md`, slice F1). It reads only your effective
configuration, the catalog and usage limits, never guesses how an account is paid, and always names a model:
exit 0 dispatch with `launch`; 10 needs a yes (`aipex route approve --id <id> --quote "<the person's words>"`;
the approver of a company account confirms with a terminal-only token) or a written reason; 12 asks how an
account is paid; 13 is a catalog gap. Each decision is one line in `.aipex/router/ledger.jsonl` (no billing,
label or path; `--dry-run` writes nothing). Leadership is not routed. `aipex catalog show|validate` reads the
shipped catalog merged with `~/.aipex/catalog.json` (dated prices, never a stored order); `aipex catalog refresh [--review]`
lists what installed CLIs report (new, removed, repriced models) without touching policy, and `aipex catalog apply <review-id>` writes
it through the journal, with a human approval token when a new model is in it (spec 012 §6.3); shipped models are
aliases a harness documents, else `null` until you fill them in. In Claude Code a PreToolUse hook refuses a
subagent or a harness launch with no explicit model; other harnesses get one line in the instruction block.
The guard turns on by itself after onboarding: until one account has a known billing it lets every call through.

Brakes and mix (slice F2): `aipex route` reads the band of each account from `aipex limits`. An account at
`minimum` comes after the others and runs one front at a time, one class down (`decelerate` in the decision);
when every account is tight the least tight one runs. A provider block (`blocked`) gets no work; at `limit` (or with no reading, `unknown`) it comes after a clear one and gets no
work once `--parallel-live <n>` reaches the brake's `maxFronts`; the coordinator's account (`--coordinator`, else
`policy.leadership`) gets workers only while it is clear, unless it is the last one left (`LEADER_RESERVE_LAST`).
A bucket over its `policy.mix` share goes last, a harness at its `policy.caps.spend` is skipped. When nothing is
left `route` exits 11 with `brake`: wait, keep the unit queued and route it again when a front frees or at
`brake.until`; it exits 14 only on your own order (`aipex pause` sets `policy.pause` in your user policy, `aipex resume` lifts it, or every account past your
spend cap). After a worker ends, record what it spent with
`aipex route outcome --id <id> --result ok|retry|failed [--qa pass|reject] [--tokens n] [--minutes n] [--cost x]`;
these lines feed the mix, the spend caps and the `ledger` origin of `aipex limits` (estimated, and blind to work
routed outside this workspace).
Escalation and QA (slice F3): after a failed try, route the retry with `aipex route --prev <id>` and, when you know
it, `--last-failure qa-reject|self-report-stuck|tests-red-after-fix|wrong-scope|rate-limited` (`--attempt <n>`
otherwise counts tries; an outcome with `--qa reject` counts as `qa-reject`). A failure climbs one step of the
ladder (next effort, then the next model), never past a gate; `wrong-scope` keeps the step and asks for a new brief;
`rate-limited` moves sideways to another harness. After `policy.escalation.maxStepsUp` steps `route` exits 10
`ESCALATION_EXHAUSTED`: two attempts, then deliver as is and the owner decides. Each decision names its `next` step,
and one that needs QA names `qa.suggested`, a QA route on another model; a QA route with no other model exits 13
`QA_NO_OTHER_MODEL`, never a same-model QA.
`aipex doctor` also reports `CATALOG_GAP`. It reports `LEGACY_PATH_PRESENT` (info, with the command to remove the old folder) and `STRAY_USER_ROLES` (a `roles/` folder AIPEx never reads). Info alone exits 0.
Cortex (spec 023): a leader or manager asks one hard question with `aipex cortex open --question "<q>" --trigger T1..T6`
(`--kind <k>` with T5, `--context <ptr>` up to 10, `--drafts none|spec|plan`, `--budget-tokens n`, `--repo r`, `--away`).
It routes a read-only consult, another provider first, writes `.aipex/cortex/<id>/brief.md` and prints the launch.
By default one live Cortex per coordinator and 8 per manager tree; one more needs the live manager (`aipex cortex approve
--id <id> --by-manager <session>`) or your quoted yes (`--quote`); past the tree value only your own yes opens one, never in away mode; a model heavier than the leader's asks once per session
(`cortex.approval: ask-first`); the daily token ceiling asks you once per day budget. A blocked consult keeps its id:
approve, then `aipex cortex open --id <id>`. In away mode nothing is asked: past the cap it waits (exit 11), and at the daily ceiling the consult opens decelerated (one class down, half the budget, one live). `aipex cortex close --id <id>
[--result adopted|partial|discarded|aborted] [--tokens n] [--report -]` checks the six report headings and flags files
changed outside the consult folder (`CORTEX_WROTE_CODE`); `aipex cortex status` prints live consults, spend and the
nudge and the last approvals (a temporary view); `aipex cortex hire (--repo r | --general) --name <name>` adds a Cortex persona. The session that asked cannot approve
its own consult (`CORTEX_SELF_APPROVE`). `close` refuses more than 3 draft files (`CORTEX_DRAFTS_LIMIT`);
`aipex cortex adopt --id <id> --draft <name> --to <path>` copies one draft to a new path in the workspace (you commit it);
`aipex cortex prune --older-than <days> [--dry-run]` removes folders of consults closed that long ago, never a live or pending one.
Codex and Gemini ship with models; Cursor, Copilot and Kimi ship with `model: null`, so for them `aipex doctor` reports `CATALOG_GAP` and `aipex route` exits 13 until you fill in the models in `~/.aipex/catalog.json`.

### First run

`aipex init` asks one question per assistant it finds on this machine: how that account is paid (for a subscription,
which plan; the plans AIPEx knows are listed as options). No option is pre-selected and nothing is guessed from
the assistant's name, a key, an environment variable or a file; "I don't know" is a valid answer and keeps that
account out of routing until you answer. The quick path stores preset `moderate`, leadership on the strongest model
of the assistant that runs `init`, and the answers (with who and when). `aipex init --full` asks the ten questions of
`specs/010-router.md` §4.2; `--only <section>` (`harnesses`, `accounts`, `leadership`, `profile`, `permissiveness`,
`caps`, `approvers`, `mix`) or `--edit` asks again with your values as defaults and keeps what you edited by hand
("kept (your edit)"). `aipex account add --id <id>` or `--harness <h>` adds or answers one account (the exit 12 question
of `aipex route` names this command). Everything is written to your user folder as one journaled change (`via: init`);
the project folder is never written. `aipex init --answers <file> --dry-run` checks an answers file and writes a
single-use token to your terminal only; `AIPEX_HUMAN_APPROVAL=<token> aipex init --answers <file>` applies it. Without a
valid token nothing is written (exit 5). Today `init` without a terminal refuses. (Decided by the PE on 2026-12-02 (yes): a read-only `--dry-run` and `aipex init --answers-template` work without a terminal; a real `init` without a terminal still refuses.)
`aipex pause [--reason "<words>"]` and `aipex resume` are your stop order: they ask your yes at a terminal (or take the same
token, `--dry-run` first), write `policy.pause` in your user folder as one journaled change (`via: pause`), and are
refused with exit 5 `OWNER_ORDER_REQUIRED` when no person answers. Your yes is asked for and journaled, so an agent that
follows the contract neither pauses nor resumes on its own; this is not a lock against an agent that fakes a terminal.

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
- Workspace state is in `<workspace>/.aipex/` (roles, `config.json` with `pairs`,
  `workspace.json`, `layout.json`, `manifest.json`, and a `.gitignore` for the local-only
  folders such as `roles/`). It is created only when `.aipe/` already exists. AIPEx reads `.aipe/` (AIPe's folder) and
  never writes there. The full list of files and owners, and the migration from earlier
  layouts, is in `specs/015-state-paths-migration.md`.
- User config is `~/.aipex/config.json` and is never read from a workspace:
  - `liveSessionsCommand`: an argv array, for example `["my-tool", "list-live"]`, printing
    live session ids. It runs without a shell, for `roster` and the session context. Unset, AIPEx asks
    `agentop session ls --json` (5 s, read-only) unless `agentistics.mode` is `off`.
  - `sessionIdEnv`: names of environment variables that hold the session id (empty by default).

### Session id

`aipex-role` needs the id of the session. In order: `--session <id>`, `AIPEX_SESSION_ID`,
the variables named in `sessionIdEnv`, the `session_id` the Claude Code hook receives, and `AGENTOP_MANAGED_ID`.
The session start context prints the id it saw, so a session can pass `--session` itself.

### Roles, tasks and handoff

`aipex-role set --role manager|leader|worker|cortex` also takes `--task <id>` and `--handoff <workspace-relative path>`.
A `cortex` needs `--superior <leader or manager session>` and `--consult-id <id>`. `aipex-role inherit --session NEW --from OLD`
changes only local role records and prints one JSON document (`handoff`, `local[]`, `subordinates[]`); a rerun
changes nothing. Exit 5 means the PE must decide (`ALREADY_INHERITED`, `SUCCESSOR_HAS_ROLE`); `--transport`, `--status`
and `--ack` exit 2 `ADAPTER_ONLY`. The steps after it are in `method/leadership-handoff.md`.
With Agentistics, `aipex agentistics handoff --session NEW --from OLD` runs that `inherit` and prints the step plan
(`steps[]`, `next`, `complete`, `closeAllowed`); `--ack <step> --result ok|failed [--code <c>]` records a result,
`--retry <step>` reopens a failed step once, `--status` is read-only. Without Agentistics it warns `AGENTISTICS_ABSENT`
and lists no steps. Usage: skill `agentistics`, `method/agentistics-adapter.md`.
`aipex agentistics terminals [--fix] [--json] [--background]` finds live sessions of AIPEx projects that came back without a terminal after a restart and, with `--fix`, reattaches them (`agentop session attach`); a `SessionStart` hook does it on its own unless `agentistics.keepTerminals` is `false` (spec 048).
`aipex-resolve --role cortex [--repo R]` reads the overlay `.aipex/personas.cortex.yaml` and falls back to the general Cortex.

### Environment

| Variable | Effect |
|---|---|
| `AIPEX_LANG` | `en`, `es` or `pt` for messages (default: from `LANG` or `LC_ALL`; anything else is English) |
| `AIPEX_SESSION_ID` | session id for `aipex-role` |
| `AGENTOP_MANAGED_ID` | set by Agentistics; session id only when no other source above gives one |
| `AIPEX_WORKSPACE` | workspace folder (must contain `.aipe/`) |
| `AIPEX_PAIR_ANY` | `1` or `true` lets a half-staged pair commit anyway |
| `AIPEX_HOME` | replaces `~/.aipex` |

The pair guard only applies to files of a group that exist in the repository, so a
workspace with only `AGENTS.md` commits without an escape.

## With or without Agentistics

AIPEx works on its own and inside Agentistics alike (owner decision 2026-11-24). A few features
belong to Agentistics: they are native in AIPEx but appear only when Agentistics is present, and
without it AIPEx loses them without breaking (specs 018 and 019). The handoff engine, the Nay roster file and the
tip ship now:

| Feature | With Agentistics | Without Agentistics |
|---|---|---|
| Leadership handoff | automated sequence (role, task link, group, adopt workers, retire) through the adapter | the handoff document and the method; `aipex-role inherit` only updates role records |
| Nay | assistant parallel to the manager; asks you before each manager she opens; `role set` and `inherit` keep `.aipex/nay/roster.json` | absent, no files written |
| Cortex (heavy-reasoning advisor, `specs/023-cortex.md`) | session on a subtask labelled `aipex:cortex`, manager approval by message, handback of the report | native subagent or the harness's own exec, local ledger, same brief and report |
| Agentistics tip | not shown | one line at the end of `aipex status`, `aipex limits` or `aipex doctor` on a terminal, never with `--json` or `--quiet`, at most once a week (`hints.periodDays`); `aipex hints off` |

## Token cost, measured

AIPEx adds fixed context to every session: about 1.1 to 1.3 thousand estimated tokens (SessionStart hook 38 to 237, installer block 390, skill and agent descriptions 700; `chars / 4`, an estimate). What it saves (cheaper model routing, less rework) is **not yet shown by data** on a fresh install: the router and value ledgers are empty until you use them. `node scripts/measure-tokens.mjs` reproduces the numbers offline and separates measured, estimated and not measured; table and method in [docs/TOKENS.md](docs/TOKENS.md).

## What's inside

| Path | Purpose |
|---|---|
| `.claude-plugin/` | plugin manifest and marketplace entry |
| `hooks/hooks.json` | SessionStart hook that injects the current role context (at most 1,200 characters; above that it prints one `OVER_BUDGET` line instead, never a cut text), and a `PreToolUse` guard that refuses a dispatch or harness launch with no explicit model (`specs/010-router.md` §3.10); a second SessionStart hook reattaches Agentistics sessions left without a terminal (spec 048) |
| `skills/` | operate-laws, leadership, dispatch, proportional-checks, report, config-chat, adjust-chat, agentistics |
| `agents/` | interface-behavior, visual-polish, mirror-and-docs, sweep (the `model:` line of each file is where the model is changed), plus `cortex` (read-only advisor for one hard question, no fixed model) |
| `scripts/` | role, specialist resolver and pair guard (Node, no dependencies) |
| `bin/` | `aipex-role`, `aipex-resolve` shims on the Bash tool PATH (Node 18+) |
| `method/` | the method documents |
| `install.mjs` | installer for any harness |
| `specs/` | specifications; `aipex status` (spec 024) answers "where am I" in one read-only command; `aipex runtime gc` (spec 025) dry-run collects superseded runtime versions; `aipex spend` and `aipex spend report` (spec 011) summarize ledger spend, reference cost, pacing and ceilings; `aipex sync-upstream` (spec 026) renders proposed upstream policy YAML files and `sync.diff`; `aipex value` (spec 028) records and compares local before/after task metrics |
