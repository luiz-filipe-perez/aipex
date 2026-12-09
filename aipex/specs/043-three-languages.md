# Spec 043: AIPEx in three languages

Status: implemented. Owner (2026-12-09): "Make AIPEx work well in English, Spanish and pt-BR from the start. All the core is in English, and keep it that way."

## 1. Summary

AIPEx speaks `en` (base), `es` (neutral Latin-American Spanish, informal `tú`) and `pt` (pt-BR) from the first run. Only what a person reads in a terminal or a guide is translated; the core stays English. Adds Spanish to what [009](009-workspace-and-i18n.md) §3 did for Portuguese.

## 2. Rules

- **R1** Codes stay `en | es | pt`.
- **R2** The core stays English: code, identifiers, JSON fields and values, error and exit codes, config keys, specs, code comments, commit messages, the English docs. Product terms stay untranslated in every language: `standalone` (the one name of the mode, [042](042-standalone.md) P3), `agentistics`, command names, flags, `Claude`, `Codex`, `Gemini`.
- **R3** Choice of language: `--lang es` wins; else `AIPEX_LANG`, else `LANG` / `LC_ALL` starting with `es` gives Spanish, `pt` Portuguese, anything else English. Every command that accepts `--lang` accepts `es`; `--lang fr` is still a usage error (exit 2).
- **R4** Missing Spanish text falls back to English, never to a key or to Portuguese.
- **R5** Scope: every human-facing message of the CLI and of the plugin hooks: install and uninstall, `--help`, usage errors ([041](041-error-usability.md)), `init` (questions, plan offers, the diff, confirmations), `status`, `route`, `limits`, `account`, `doctor`, `config`, `value`, `spend`, `learn`, `migrate`, `runtime gc`, `catalog`, `adjust`, `cortex`, `package` messages, the approval messages ([040](040-approval-messages.md)), the SessionStart text and the model guard. Developer-only tooling with no pt text (release-check, contract-check, fork-sync, `report` drafts) stays English.
- **R6** One column per language. The tables live in `aipex/scripts/lib/*-i18n.mjs` and in the table of each script; a table entry is `[en, pt, es]`, a language block holds the same keys in each language, and `common-i18n.mjs` offers `pick(tuple, lang)`, `L(lang, en, pt, es)`, `withEs(table, es)` and `msgObj`. Adding a language is one column, not a new `lang === 'pt' ?` ternary.
- **R7** JSON stays one shape in every language: a message object carries `message_en`, `message_pt` and `message_es` (`rule_*`, `question_*`, `description_*` likewise where they exist). JSON schemas keep `description_en` / `description_pt` (developer data, not shown to a person).
- **R8** Docs: [PRIMEROS-PASOS.md](../docs/PRIMEROS-PASOS.md) is the Spanish counterpart of [GETTING-STARTED.md](../docs/GETTING-STARTED.md) and [GUIA-INICIO.md](../docs/GUIA-INICIO.md), same steps, run against the real commands; the three guides and both READMEs link to each other. Specs and OWNER docs are not translated.

## 3. Acceptance criteria

- **A1** Parity: every key of every i18n table has non-empty `en`, `es` and `pt`, and `es` differs from `en` wherever `pt` does; every `message_pt` data field has a `message_es` sibling.
- **A2** `--lang es`, `AIPEX_LANG=es`, `LANG=es_MX.UTF-8`, `LANG=es_ES.UTF-8`, `LC_ALL=es_AR.UTF-8` give Spanish; an unknown language gives English; `AIPEX_LANG=pt` beats `LANG=es`.
- **A3** End to end in Spanish on a temporary HOME: `install --dry-run`, `--help`, `status` before and after `init`, `init` without a terminal, a usage error and an approval message, with no Portuguese word and no English sentence.
- **A4** The English and Portuguese outputs do not change, except that `--help`, the unknown-command and `--workspace` usage errors now also speak Portuguese. The `config validate` and `config migrate` messages (`Valid.`, `Nothing to migrate.`) and the usage errors of `aipex role` and `aipex runtime` now also come in one language only (Portuguese for `pt`).

Tests: `aipex/tests/three-languages.test.mjs`.

## 4. Left in English on purpose

`report` drafts and their notices (the body is sent to a public issue tracker), `release-check`, `contract-check`, `fork-sync`, the `description_*` of the JSON schemas, the README written to `state/nay/` (read by a model, not a person), the long English sentences of `config set` that explain a change (`It raises spend.`), and the column labels of `spend` tables. English and Portuguese had the same gaps; Spanish falls back to English there (R4).
