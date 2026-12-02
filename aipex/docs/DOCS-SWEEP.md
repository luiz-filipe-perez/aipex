# Docs sweep, 2026-12-02

Status: record. Branch `w/docs-sweep`. Markdown only, plus one test.

## Done
- [INDEX](INDEX.md): single entry point, one line per doc, spec, method and skill, relative links.
- `tests/docs-links.test.mjs`: fails when a relative link, or its `#heading`, breaks in any `.md` under `aipex/` (fixtures skipped), in `.github/README.md` or in `UPSTREAM.md`. Node built-ins only. Run at the start: 0 broken (the earlier [COHERENCE](../specs/COHERENCE.md) pass had fixed them).
- `§` references: every `NNN §X.Y` in those files checked against the headings of spec NNN. 8 flagged, all false alarms (the target is a numbered list item, e.g. `035 §6.5`, `017 §2.5`, or a historical record quoting a section that COHERENCE C7 already corrected). No edit. No automated test: lists have no heading to match, so a test would need a whitelist.
- `AGENTS.md`: 7.8K to 2.7K. The per-command rule bullets moved verbatim to [MODULE-RULES](MODULE-RULES.md); nothing deleted. Still matches [STATUS-AUDIT](../specs/STATUS-AUDIT.md) and COHERENCE C18 (suite runs from `aipex/`).

## Left
- No `aipex/CLAUDE.md` exists. Not created: the pair guard (spec 006) would then require two files kept in step, and nothing needs it.
- Long specs (010 55K, 012 54K, 023 51K, 018 40K, 015 37K) were not cut: they hold decisions with `file:line` evidence, and a summary risks losing one. Each has an `## Index`; cutting needs the owner of each spec.
- `plans/slice-*.md` and `qa-reports/` are history; kept as is, linked from the index.
- `llms.txt` lists specs but not method, skills or the index; add a line pointing to INDEX when the file is next edited (kept out of this pass to avoid touching installed-context budgets).
- `README.md` and `README.pt-BR.md` are translations; no parity check exists yet.
