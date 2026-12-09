# Test report: AIPEx in three languages (spec 043)

Commit: see `git rev-parse HEAD` on branch w/three-languages (report committed after 2fe5a52).

- `npm test` on Node 24.16.0: tests 1249, pass 1249, fail 0 (agentop run footer: exit 0).
- `PATH=~/.nvm/versions/node/v18.20.8/bin:$PATH npm test` on Node 18.20.8: tests 1249, pass 1249, fail 0.
- New tests: aipex/tests/three-languages.test.mjs (13 tests: table parity en/es/pt, message_es next to message_pt, language choice
  for --lang es, AIPEX_LANG=es, LANG=es_MX.UTF-8, LANG=es_ES.UTF-8, LC_ALL, unknown language gives English, end to end in Spanish
  on a temporary HOME for install --dry-run, --help, status before and after init, init without a terminal, a usage error,
  an approval message, the SessionStart text and the model guard).
- Existing assertions changed: 1 (tests/router-f2.test.mjs, the `decelerate` object now also carries `message_es`).

Verdict: PASS
