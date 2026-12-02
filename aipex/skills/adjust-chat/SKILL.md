---
name: adjust-chat
description: Use when the owner states a small working preference for this project ("use pnpm here", "commits in Portuguese", "docs go in docs/") or asks which adjustments apply. Saves, edits, pauses or removes it with aipex adjust; configuration keys go to config-chat.
---

# adjust-chat

Spec 013. An adjustment is one short behaviour rule for this project, never a command, key or policy exception.

1. Run `aipex adjust list --effective --json` first. Same rule already there: say so, add nothing.
2. Classify the request:
   - A Spec 012 key, spending, a cap, permissiveness or "always use <model>": hand to `config-chat`; save no adjustment. A soft harness preference may use `--route "preferHarness=<h>[,<h>] kinds=<k>"`.
   - Low-risk (wording, package manager, doc location, local commit/PR habit): `aipex adjust add "<rule>" --why "<reason>" --quote "<their words>"`, then say in one reply the exact line, the file, the id and the undo line it prints (a real `aipex adjust` command, or "pending" until Spec 012 undo exists; never invent `aipex undo`).
   - Touches git, verification or files of other people: show the exact line and wait for a human yes (the CLI asks it; exit 5 without it). Team file (`promote`) always needs it.
   - Forbidden (secrets, writing outside the repo, skipping approval, a command as a rule, switching off a check that can fail silently): refuse in plain words and offer the nearest allowed alternative. The CLI refuses too and writes nothing.
3. When an active adjustment changes what you do, cite it: `following adj-3: use pnpm`.
4. Two active rules that contradict each other (the CLI only sees `route` fields; you judge free text): stop the affected action and ask which to pause, edit or remove. Never pick silently. A local rule over a team rule is announced once per session.
5. "Which adjustments apply here?" is `aipex adjust list --effective`. A full budget (15 rules or 1,000 characters) gets a consolidation proposal from the CLI; never cut a rule silently.
