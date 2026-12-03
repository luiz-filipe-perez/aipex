# 034: problem reports (bugs, flow defects, friction)

Status: implemented (2026-12-02: redaction, draft core, CLI, skill, third slice §6). Plain `send` still sends nothing; §7 adds the opt-in `send --issue` behind a human gate (amended 2026-12-02, idea 6). Related: [033](033-role-declare-verify.md), [019](019-agentistics-adapter.md), [016](016-effective-config.md). Paths are relative to `aipex/`.

## 1. Problem

When AIPEx fails, or its flow does the wrong thing, the finding dies in a terminal or a chat. The maintainer never sees it.

## 2. Classes

| Class | Meaning | Example |
|---|---|---|
| `hard` | an AIPEx command, hook or skill failed | exit code, `HANDOFF_STUCK`, `CATALOG_GAP` |
| `flow` | nothing crashed, the outcome is wrong | a leader session that started as a worker (033), a handoff that left a stale parent |
| `friction` | works, but is bad to use | the same instruction repeated, a rule nobody follows |

Confidence is `certain`, `likely` or `suspected`.

## 3. Rules

- **R1 Triggers.** Known codes (`ROLE_MISMATCH` from the active `role assert` exit 3 only, not the passive session-start warning, 033 §3; `ROLE_UNVERIFIED`, `HANDOFF_STUCK`, `WORKER_PARENT_STALE`, `CATALOG_GAP`, doctor warnings), a step that failed twice, the user correcting something the method already covers, the agent noticing it bypassed a rule, or the user saying "this is an AIPEx problem". Errors of the user's project or of the harness do not count.
- **R2 Draft only.** A report is written locally to `.aipex/reports/<id>.md` and `.json`. Nothing leaves the machine.
- **R3 Redaction before anything is shown.** Replaced by placeholders: home paths (`/home`, `/Users`, `/root`, `~/`, `C:\Users` and `/mnt/<drive>/Users` in any case, also after `file://`, `\\wsl.localhost`, `\\wsl$`; a quoted path may contain spaces), e-mails, tokens and keys (GitHub, `sk-`/`xox`, AWS, Google, GitLab, npm, JWT, `Bearer`) the value of any JSON `"name": "value"` and of any `NAME=value` whose name contains key, secret, token, password, passwd, pwd or credential. Applied to command, summary, output, code and env fields. **Known limit:** the core does not know the workspace, so it cannot hide "anything under a workspace path"; it also does not detect user names, repository or company names, hostnames, URL credentials, or unquoted paths with spaces (the part after the space stays). `report send --issue` (§7) adds NFKC, zero-width stripping and URL-decoding (one and two passes) before its own checks; plain `show`/`send` still do not. The user always sees the final text, and the CLI slice must show it before any send.
- **R4 Send only with the user's yes**, one report at a time: to the owner directly when the install knows the owner (Agentistics notice), otherwise as a GitHub issue (`gh issue create`, label `bug`; a prefilled link when `gh` is absent). Never automatic, never in away mode.
- **R5 Low noise.** One report per distinct problem (fingerprint of class, code and command); `friction` and `suspected` stay drafts; the question is asked once, at the end of a delivery or a check-in, never in the middle of a task.
- **R6 Off switch.** `reports.enabled` (default `true` for drafting, sending always asks).
- **R7 Improvements** (label `enhancement`) reuse the same path later.

## 4. First slice

`scripts/lib/report-core.mjs`: `redact(text)` (partial, see R3 limits), `fingerprint(r)` (script basename, not its directory), `makeReport(input)`, with tests. No sending, no CLI yet.

## 5. Second slice: CLI, skill, key

- `scripts/report.mjs`: `aipex report draft|list|show|send`. `draft` writes `.aipex/reports/<id>.md` and `.json` (row in 015 §3.1, ignored by git) through `makeReport`; a repeated fingerprint is reported as a duplicate and not rewritten; exit 4 when `reports.enabled` is `false`. `show` and `send` redact again on output. `send` only prints the final text and the suggested `gh issue create --label bug --body-file ...`; it never runs it and never calls the network.
- `skills/report/SKILL.md`: the R1 triggers by class and the rule to ask once, at the end of a delivery or at a check-in.
- `reports.enabled` in 016 (any layer, default `true`).

## 6. Third slice

- **Owner notice.** In a managed Agentistics session (`AGENTOP_MANAGED_ID` set) `draft` of a reportable problem returns `notice` (id, class, how to read it; never the body). The model passes it to `agentistics_session_notify`. Informative only: not a question, never blocks, and no process or network is started by AIPEx.
- **Prefilled link.** `send` also prints `<repository>/issues/new?labels=...&title=...&body=...` (repository from `.claude-plugin/plugin.json`, body redacted and capped at 4000 characters). Nothing is sent until the owner opens it and submits.
- **R7.** `draft --kind enhancement` (default `bug`): own id, label `enhancement` in the `gh` command and the link.
- **Triggers** in `skills/report/SKILL.md` follow R1 by class (done in slice 2) plus the notice and `--kind` steps.

## 7. Fourth slice: `report send <id> --issue` (opens an issue in the fork)

Plain `send` is unchanged. `--issue` is the only path in AIPEx that leaves the machine for a report, so it is gated three ways.

- **Target.** Fixed constant `luiz-filipe-perez/aipex-fork` (passed as `gh issue create --repo`), never read from config, env or the draft file. Label `bug` or `enhancement` from the report kind.
- **Order.** (1) `reports.enabled: false` → exit 4. (2) Build the body (below) and run the suspicious-pattern check; a hit → exit 7, nothing shown as sendable, nothing sent. (3) `gh` missing or not authenticated (`gh auth status`) → **safe queue**: print the final text, the manual `gh issue create --repo ... --body-file ...` command and the prefilled link, send nothing, exit 6; no token is issued. (4) Without `AIPEX_HUMAN_APPROVAL`: write the exact text to the interactive terminal and issue a single-use token (012 §4.3) bound to the sha256 of repo + label + title + body, also to the terminal only; the text is printed on stdout too; nothing is sent, exit 0; no terminal → exit 5, nothing stored. (5) With a valid token for exactly this text: consume it, run `gh` once, print the issue URL, exit 0. A token for different text (draft edited in between) is refused, exit 5. Never in away mode: there is no terminal then, so (4) refuses.
- **Body.** Built from the draft, redacted again right before the send, laid out with the section headings of `.github/ISSUE_TEMPLATE` (`bug_report.md` for `bug`, `feature_request.md` for `enhancement`; headings copied as constants, a test compares them with the files). Sections the draft cannot fill say `Not provided.`. Anything the draft does not hold (paths, e-mail, tokens, hostnames) is never added; AIPEx adds only its own version and OS family.
- **Suspicious check** after redaction (R3 limits stay): refuse if the body still holds `/home/`, `/Users/`, `C:\Users`, `\\wsl`, an `@` inside an address-like word, a URL with credentials (also tested before redaction, which leaves the user name), a 32+ character run of letters and digits, or if `redact(body) !== body` (not idempotent). A refusal is a fix-the-draft message, not a bypass. Also refused: a hint word (key, token, secret, password, passwd, senha, segredo, credential, auth, bearer, cookie, session) (also es clave, contraseña, llave; fr mot de passe, clé, jeton; de Passwort, Kennwort, Schlüssel, Geheimnis; it chiave, segreto, parola d'ordine) followed on its line or the 3 lines after it by a 16+ character blob or a `:`/`=` value, digits not required; the headers Authorization, Proxy-Authorization, Cookie, Set-Cookie, X-Api-Key, X-Auth-Token, X-Amz-Security-Token; a word that mixes Latin letters with Cyrillic, Greek, IPA or Latin Extended-B letters, judged after dropping combining marks and digits from it (message: "caracteres não latinos de aparência enganosa"; Latin-1 and Latin Extended-A accents stay free); an RFC1918 address only in host/connection context (after `@`, `//`, host, ip, addr, server, from, to, connect, or before `:port`), never in `version 10.1.2.3`; `.internal/.local/.corp/.lan/.intranet` only as a hostname suffix (`nas.local`).
  **Limits, honestly (this is a heuristic, not a guarantee):** not detected are a short secret with no hint word; an arbitrary public hostname; a hint word in a language outside the list above; a value more than 3 lines after its hint word; Base64 or other blobs with no hint word. The owner reads the exact text shown before the yes; that is the last guard, and the gate is not hunted further. The hint rule is fail-closed and can refuse long ordinary words or paths next to a hint word.
- **Injection.** `gh` is run with an argument array (no shell). The body goes to `gh` on stdin (`--body-file -`), exactly the bytes the owner approved, never as an argument and never re-read from the `<id>.issue.md` file. In the body `@` becomes `&#64;` (no pings), `<` becomes `&lt;` (no HTML), `#<digits>` is not linked (`#&#8203;` is not used; `&#35;` instead), and a run of three or more backticks inside user text is broken so a fence cannot be closed early. The title is one line, shell-free, 120 characters.
- **Owner notice.** Informative only; the issue URL is printed. Failure of `gh` after consuming the token prints its stderr (redacted) and exits 1; asking again needs a new token.
- **Tests** use a stub `gh` first in `PATH` and an isolated `HOME`; no test reaches the network.

Exit codes of `send --issue`: 0 sent (or: text shown and token issued, waiting for the yes), 1 `gh` failed, 4 reports disabled, 5 no yes (no terminal, no token or a token for other text), 6 queued (no `gh` or not signed in), 7 suspicious pattern.
