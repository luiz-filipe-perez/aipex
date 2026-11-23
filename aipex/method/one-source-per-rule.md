# One source per rule

**In one sentence:** every rule lives in exactly one file, and every other mention is a pointer.
**When a rule changes, change the source and check the pointers; never edit a copy.**

## Why

Copies drift. Two files that say the same rule in different words will, within weeks, say two different rules, and the reader cannot tell which one wins.
An audit of one workspace found eleven such conflicts and two plain duplicates, all from rules written twice.

## The method

1. **Keep a rule inventory:** one table, kept next to the rules.
2. **Write one row per rule.** Columns: rule, single source, pointers, who needs it.
3. **A pointer is a link plus at most one line.** It never restates the rule.
4. **When the rule changes,** edit the source, then open each pointer and confirm it still says the same thing.
5. **On conflict, the newest decision wins,** and the older text is rewritten, not left standing.

## Template

| Rule | Single source | Pointers | Who needs it |
|---|---|---|---|
| (the rule in one line) | `path/to/file.md` section | other files that mention it | leader, worker, QA |

Also keep a small table of who reads what at session start (instruction file, memory, skill, briefing), because some harnesses read only one of them. A rule that a harness cannot read does not exist for that harness, so write it where that harness looks.

## Two-file pairs

If two instruction files must tell the same story (for example one per harness), name which one is the source, and add a pre-commit check that blocks a commit touching only one of the two. The check cannot compare content, so whoever edits one edits the other.

## Precedence

Write down which layer wins when layers disagree. A suggested order, strongest first: the PE's last instruction, the project's laws, the method docs, tool or harness defaults.

## Conflict log

Keep a short table of conflicts found and how each was resolved (what, which text changed). It stops the same argument being reopened.
