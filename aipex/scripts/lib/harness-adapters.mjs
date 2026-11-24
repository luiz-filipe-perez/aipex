// Spec 020 §3.2.2: what each installed harness declares for the Spec 010 router and guard. The shipped catalog
// (`scripts/data/catalog.json`) copies `launch` and `preToolHook`; `tests/catalog.test.mjs` keeps them equal.
// `launch.command` starts a non-interactive run, `launch.model` passes the model, `effort.how` is `arg`, `suffix`,
// `frontmatter` (the role file carries it) or `none`; `readOnly`, when present, is the harness's read-only mode
// (Spec 023 §3.10). `preToolHook` says whether AIPEx installs the explicit-model guard as a pre-tool hook there;
// without it the managed instruction block carries the one-line fallback (020 §3.2). No model names here.
export const ADAPTERS = Object.freeze({
  claude: {
    launch: { command: ['claude', '-p'], model: ['--model', '{model}'], effort: { how: 'frontmatter' } },
    preToolHook: true,
  },
  codex: {
    launch: {
      command: ['codex', 'exec'], model: ['-m', '{model}'],
      effort: { how: 'arg', arg: ['-c', 'model_reasoning_effort={effort}'], map: { max: 'xhigh' } },
      readOnly: ['-s', 'read-only'],
    },
    preToolHook: false,
  },
  gemini: {
    launch: { command: ['gemini'], model: ['-m', '{model}'], effort: { how: 'none' } },
    preToolHook: false,
  },
});
