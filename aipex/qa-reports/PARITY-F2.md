# PARITY-F2

Scope: shared native-adapter ownership layer only. No Codex or Gemini native hook, agent, skill, trust-store, or global Git-hook behavior was enabled.

Evidence, run in a disposable `agentop run --rm` environment on 2026-12-10:

- `node --test tests/adapter-files.test.mjs tests/harness-contract.test.mjs tests/harness-parity.test.mjs`: 60 passing focused tests on Node 24.
- `nice -n 15 taskset -c 0-2 agentop run --rm -- npm test`: full suite passed on Node 24.
- `nice -n 15 taskset -c 0-2 agentop run --rm -- sh -c 'PATH=/home/luizperez/.nvm/versions/node/v18.20.8/bin:$PATH npm test'`: full suite passed on Node 18.20.8.
- JSON, TOML, and Markdown ownership tests install twice, uninstall, preserve user content, reject malformed configuration/symlinks/absolute sources, and keep dry runs byte-clean.
- Contract test compares temporary-HOME snapshots before and after `--dry-run` for Claude, Codex, and Gemini; all are exactly equal.
- The install golden changes only because the new `scripts/lib/adapter-files.mjs` runtime helper must ship with the installer.
- Mutation control: replacing JSON-group deletion with a no-op made `F2 JSON groups install twice, preserve user keys, and uninstall only owned groups` fail (`false !== true` at the uninstall assertion). The mutation was reverted before verification.

Pending: attach the final-commit test evidence to the Agentask subtask before review.

## Veredito

Veredito: pronto para revisão do líder; a implementação preserva o fallback Markdown e não habilita integrações nativas antes das etapas F3/F4.
