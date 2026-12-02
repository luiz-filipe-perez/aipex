---
name: config-chat
description: Use when the person asks to change how AIPEx behaves (spend, asking, a model, a cap, undo). Applies it only through the aipex CLI.
---

# config-chat

Spec 012 §4. Every write goes through `aipex`. **Never edit a configuration, state or journal file yourself**, never
run a command that writes them, and never set `NODE_TEST_CONTEXT` or fake a terminal.

## Flow

1. Read: `aipex config show --effective --source --json`, and `aipex explain <key> --json` for the keys that matter.
2. Map the wish to keys with the table below. Never invent a key. If ambiguous, ask one short question.
3. Propose: the same command with `--dry-run --json --via skill --why "<the wish>"`. Show the person the exact diff, the
   effect in one to three sentences, whether it is temporary, and what it costs or risks.
4. Decide from `needsApproval`:
   - `null` (it only lowers spend or permissiveness, or is neutral): apply it and announce it in one line.
   - not `null`, or exit code **5** (a gated dry run with no terminal; `warnings[0].id` is `NO_TERMINAL`): this is not a
     failure and not a retry. **Stop and ask**. A yes in chat is not enough for the CLI: the person runs the same command in their
     own terminal (it asks them), or, when the dry run wrote a token to their terminal, they give it to you and you run
     that exact command with `AIPEX_HUMAN_APPROVAL=<token>`. Never read a token from anywhere else.
5. Apply: the same command without `--dry-run`, with `--yes`.
6. Confirm with the change id and how to undo: "say undo, or `aipex undo <id>`".

## Wish to change

| Person says | Command | Approval |
|---|---|---|
| "be more economical this week" | `aipex profile use frugal --until eow` | none at level 1 to 3, a yes at level 0 |
| "stop using the biggest model for now" | `aipex config set freeze.classes frontier --expires 2h` | same |
| "let it use the flagship for design without asking" | `aipex config set allow <harness>:frontier --kinds design --expires <time>`; permanent: `aipex config set policy.gates.human '<list without it>'` | always a yes: it raises spend |
| "just decide, stop asking me" | `aipex config set policy.permissiveness 3` | always a yes |
| "cap my weekend at 20 percent" | `aipex config set policy.caps.spend.<harness>.weekPct 20` | none |
| "I now pay per token on this one" | `aipex account add` (the person answers; never infer billing from a plan name, env var, key or file) | the person only |
| "stop everything" / "go on again" | `aipex pause` / `aipex resume`, only from the owner's own words | the owner only |
| anything that runs a command | not from this skill: the person edits the user `config.json` | the person only |

## Undo and review

- "Undo that": `aipex undo --dry-run --json --via skill`, show what reverts, then apply by the same rule as above.
  Undoing a raise needs no yes; undoing a saving needs one.
- "What changed?": `aipex history --since 30d --json`.
- Temporary changes: `aipex overrides list|cancel <id>|extend <id> <duration>`.
