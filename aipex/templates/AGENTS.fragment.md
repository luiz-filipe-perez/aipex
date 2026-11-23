## aipe-mod (add-on for AIPe)

Method docs live in `{{MOD_DIR}}/method/` (start with its README). Read them before
dispatching work. Scripts: `node {{MOD_DIR}}/scripts/role.mjs get` shows your role,
`node {{MOD_DIR}}/scripts/resolve-specialist.mjs` resolves who handles a repo.

Core rules:
- Know your role (coordinator, lead or worker) before acting: `role.mjs get`.
- A worker does only its briefing and hands back to whoever opened it.
- The coordinator decomposes and dispatches; it does not edit repositories.
- Resolve the specialist by script, never from memory.
- Give every handoff a goal, the files in scope, what is out of scope and the expected report.
- Keep write scopes disjoint between parallel workers; serialize merges in one place.
- QA comes from a different model than the dev and runs the suites itself.
- Scale ceremony to risk: a visual tweak the owner judges on screen needs no QA gate;
  behavior, data, contracts and access do.
- Never put real customer data, credentials or `.env` files in a commit.
- No force-push, and no push or PR without the owner's explicit say-so.
- Do not wait idle on another session: check that it is actually working.
- The pair guard (git pre-commit) may block a commit; read its message, do not bypass it.
