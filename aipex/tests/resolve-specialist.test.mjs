import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(here, '..', 'scripts', 'resolve-specialist.mjs');
const FIXTURE = path.join(here, 'fixtures', 'registry');

function resolver(args, { cwd = FIXTURE, env = {} } = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: '', AIPEX_LANG: 'en', ...env },
  });
  return { code: r.status, out: r.stdout, err: r.stderr, json: r.stdout ? JSON.parse(r.stdout) : null };
}

function workspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resolve-test-'));
  fs.cpSync(FIXTURE, dir, { recursive: true });
  return dir;
}
const read = (ws, rel) => fs.readFileSync(path.join(ws, rel), 'utf8');
const write = (ws, rel, s) => fs.writeFileSync(path.join(ws, rel), s);
function mutate(ws, rel, from, to) {
  const s = read(ws, rel);
  assert.ok(s.includes(from), `fixture lacks ${from}`);
  write(ws, rel, s.replace(from, to));
}
function trySymlink(target, link, type) {
  try {
    fs.symlinkSync(target, link, type);
    return true;
  } catch {
    return false;
  }
}
const withWs = (fn) => (t) => {
  const ws = workspace();
  try {
    return fn(ws, t);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
};

const MATRIX = [
  ['repo-a', null, 'dev', 'Orion'],
  ['repo-a', null, 'qa', 'Vega'],
  ['repo-b', null, 'dev', 'Lyra'],
  ['repo-b', null, 'qa', 'Rigel'],
  ['mono', 'alpha', 'dev', 'Altair'],
  ['mono', 'alpha', 'qa', 'Deneb'],
  ['mono', 'beta', 'dev', 'Sirius'],
  ['mono', 'beta', 'qa', 'Capella'],
];

test('full matrix resolves and prints a single JSON object', () => {
  for (const [repo, pkg, role, persona] of MATRIX) {
    const args = ['--repo', repo, '--role', role, ...(pkg ? ['--package', pkg] : [])];
    const r = resolver(args);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out.trim().split('\n').length, 1);
    assert.equal(r.json.schema, 'aipe.specialist-resolution/v1');
    assert.equal(r.json.persona, persona);
    assert.equal(r.json.repo, repo);
    assert.equal(r.json.package, pkg);
    assert.equal(r.json.persona_package, pkg);
    assert.ok(fs.statSync(r.json.skill_path).isFile());
    assert.equal(r.json.dispatchable, true);
  }
});

test('--check validates the whole registry', () => {
  const r = resolver(['--check']);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.status, 'ok');
  assert.equal(r.json.coordinator, 'Lead');
  assert.equal(r.json.specialists, MATRIX.length);
  assert.equal(r.json.routes, MATRIX.length);
  assert.deepEqual(r.json.warnings, []);
});

test('workspace is found from an ancestor and from CLAUDE_PROJECT_DIR', () => {
  const nested = path.join(FIXTURE, 'mono', 'packages', 'alpha');
  assert.equal(resolver(['--check'], { cwd: nested }).code, 0);
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'resolve-cwd-'));
  try {
    assert.equal(resolver(['--check'], { cwd: elsewhere }).code, 3);
    assert.equal(resolver(['--check'], { cwd: elsewhere, env: { CLAUDE_PROJECT_DIR: FIXTURE } }).code, 0);
    // I3: a session opened inside a repo of the workspace, and AIPEX_WORKSPACE
    assert.equal(resolver(['--check'], { cwd: elsewhere, env: { CLAUDE_PROJECT_DIR: path.join(FIXTURE, 'repo-a') } }).code, 0);
    assert.equal(resolver(['--check'], { cwd: elsewhere, env: { AIPEX_WORKSPACE: FIXTURE } }).code, 0);
  } finally {
    fs.rmSync(elsewhere, { recursive: true, force: true });
  }
});

test('reverse lookup by persona name is case-insensitive', () => {
  const r = resolver(['--persona', 'orion']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(
    [r.json.persona, r.json.repo, r.json.package, r.json.role],
    ['Orion', 'repo-a', null, 'dev-fullstack'],
  );
});

test('package and group aliases resolve to the canonical package', () => {
  const cases = [
    ['alpha-api', 'dev', 'Altair', 'alpha', 'alpha'],
    ['misc', 'dev', 'Sirius', 'beta', 'misc'],
    ['gamma', 'qa', 'Capella', 'beta', 'misc'],
  ];
  for (const [requested, role, persona, canonical, group] of cases) {
    const r = resolver(['--repo', 'mono', '--package', requested, '--role', role]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json.persona, persona);
    assert.equal(r.json.requested_package, requested);
    assert.equal(r.json.package, requested);
    assert.equal(r.json.persona_package, canonical);
    assert.equal(r.json.package_group, group);
  }
});

test('alias whose directory is missing is resolved but not dispatchable', () => {
  const r = resolver(['--repo', 'mono', '--package', 'alpha-api', '--role', 'dev']);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.package_path_exists, false);
  assert.equal(r.json.dispatchable, false);
  assert.equal(r.json.dispatch_blocker, 'PACKAGE_PATH_MISSING');
  const ok = resolver(['--repo', 'mono', '--package', 'gamma', '--role', 'dev']);
  assert.equal(ok.json.dispatchable, true);
  assert.equal(ok.json.dispatch_blocker, null);
  assert.ok(ok.json.package_path);
});

test('a role alias works: dev-fullstack equals dev', () => {
  assert.equal(resolver(['--repo', 'repo-a', '--role', 'dev-fullstack']).json.persona, 'Orion');
});

test('persona cannot cross package scope', () => {
  const bad = resolver(['--persona', 'Altair', '--repo', 'mono', '--package', 'beta']);
  assert.equal(bad.code, 4);
  assert.equal(bad.out, '');
  assert.match(bad.err, /SCOPE_MISMATCH/);
  const badRepo = resolver(['--persona', 'Orion', '--repo', 'repo-b']);
  assert.equal(badRepo.code, 4);
  const ok = resolver(['--persona', 'Altair', '--repo', 'mono', '--package', 'alpha-api']);
  assert.equal(ok.code, 0, ok.err);
  assert.equal(ok.json.package, 'alpha-api');
  assert.equal(ok.json.persona_package, 'alpha');
});

test('monorepo without package is ambiguous (exit 5)', () => {
  const r = resolver(['--repo', 'mono', '--role', 'dev']);
  assert.equal(r.code, 5);
  assert.equal(r.out, '');
  assert.match(r.err, /AMBIGUOUS/);
  assert.match(r.err, /Altair/);
  assert.match(r.err, /Sirius/);
});

test('unknown selectors exit 4; usage errors exit 2; coordinator is not a specialist', () => {
  for (const args of [
    ['--repo', 'nope', '--role', 'dev'],
    ['--repo', 'mono', '--package', 'nope', '--role', 'qa'],
    ['--persona', 'Nobody'],
    ['--persona', 'Lead'],
  ]) {
    const r = resolver(args);
    assert.equal(r.code, 4, args.join(' '));
    assert.equal(r.out, '');
  }
  for (const args of [
    ['--repo', 'repo-a', '--role', 'designer'],
    ['--repo', 'repo-a'],
    [],
    ['--check', '--repo', 'repo-a', '--role', 'dev'],
    ['--persona', 'Orion', '--role', 'dev'],
    ['--package', 'alpha', '--persona', 'Altair'],
    ['--role', 'dev'],
    ['--repo'],
    ['--bogus'],
  ]) {
    assert.equal(resolver(args).code, 2, args.join(' '));
  }
});

test('Portuguese messages follow AIPEX_LANG and LANG', () => {
  const a = resolver(['--repo', 'mono', '--role', 'dev'], { env: { AIPEX_LANG: 'pt' } });
  assert.match(a.err, /seleção ambígua/);
  const b = resolver(['--repo', 'mono', '--role', 'dev'], { env: { AIPEX_LANG: '', LANG: 'pt_BR.UTF-8' } });
  assert.match(b.err, /seleção ambígua/);
});

test('duplicate route in the registry is rejected', withWs((ws) => {
  fs.appendFileSync(
    path.join(ws, '.aipe', 'personas.yaml'),
    '  - name: Twin\n    role: dev-fullstack\n    repo: repo-a\n    path: ./repo-a/.claude/skills/twin\n',
  );
  const r = resolver(['--check'], { cwd: ws });
  assert.equal(r.code, 3);
  assert.match(r.err, /ambiguous registry/);
  assert.match(r.err, /Orion/);
  assert.match(r.err, /Twin/);
}));

test('duplicate persona name is rejected', withWs((ws) => {
  fs.appendFileSync(
    path.join(ws, '.aipe', 'personas.yaml'),
    '  - name: ORION\n    role: qa\n    repo: repo-b\n    path: ./repo-b/.claude/skills/orion\n',
  );
  const r = resolver(['--check'], { cwd: ws });
  assert.equal(r.code, 3);
  assert.match(r.err, /ambiguous registry/);
}));

test('invalid skill path and slug/path mismatch are rejected', withWs((ws) => {
  mutate(ws, '.aipe/personas.yaml', 'skills/orion', 'skills/orion-missing');
  const r = resolver(['--repo', 'repo-a', '--role', 'dev'], { cwd: ws });
  assert.equal(r.code, 3);
  assert.match(r.err, /REGISTRY_INVALID/);
}));

test('persona pointing at another persona directory is rejected', withWs((ws) => {
  mutate(ws, '.aipe/personas.yaml', './repo-a/.claude/skills/orion', './repo-a/.claude/skills/vega');
  for (const args of [['--check'], ['--persona', 'Orion']]) {
    const r = resolver(args, { cwd: ws });
    assert.equal(r.code, 3);
    assert.match(r.err, /slug\/path mismatch|duplicate/);
  }
}));

test('two personas sharing one real directory are rejected', withWs((ws) => {
  // Same directory reached through two spellings of the registered path.
  mutate(ws, '.aipe/personas.yaml', 'path: ./repo-a/.claude/skills/vega', 'path: ./repo-a/.claude/skills/../skills/orion');
  const r = resolver(['--check'], { cwd: ws });
  assert.equal(r.code, 3);
}));

test('persona path escaping its repo is rejected', withWs((ws) => {
  mutate(ws, '.aipe/personas.yaml', './repo-a/.claude/skills/orion', './repo-b/.claude/skills/orion');
  const r = resolver(['--check'], { cwd: ws });
  assert.equal(r.code, 3);
  assert.match(r.err, /escapes repo/);
}));

test('missing or divergent reference copy is rejected (hash mismatch)', () => {
  for (const [kind, expected] of [['missing', /does not exist/], ['different', /differ/]]) {
    const ws = workspace();
    try {
      const ref = path.join(ws, '.aipe', 'personas', 'repo-a', 'orion', 'SKILL.md');
      if (kind === 'missing') fs.unlinkSync(ref);
      else fs.writeFileSync(ref, 'different content\n');
      const r = resolver(['--check'], { cwd: ws });
      assert.equal(r.code, 3);
      assert.equal(r.out, '');
      assert.match(r.err, expected);
    } finally {
      fs.rmSync(ws, { recursive: true, force: true });
    }
  }
});

test('even a one-byte difference in the installed skill is rejected', withWs((ws) => {
  fs.appendFileSync(path.join(ws, 'repo-a', '.claude', 'skills', 'orion', 'SKILL.md'), ' ');
  const r = resolver(['--check'], { cwd: ws });
  assert.equal(r.code, 3);
  assert.match(r.err, /differ/);
}));

test('reported sha256 matches the installed bytes', () => {
  const r = resolver(['--repo', 'repo-a', '--role', 'dev']);
  const bytes = fs.readFileSync(r.json.skill_path);
  assert.equal(r.json.skill_sha256, crypto.createHash('sha256').update(bytes).digest('hex'));
  assert.deepEqual(fs.readFileSync(r.json.reference_skill_path), bytes);
});

test('installed and reference SKILL.md symlinks are rejected', (t) => {
  for (const kind of ['installed', 'reference']) {
    const ws = workspace();
    try {
      const target = kind === 'installed'
        ? path.join(ws, 'repo-a', '.claude', 'skills', 'orion', 'SKILL.md')
        : path.join(ws, '.aipe', 'personas', 'repo-a', 'orion', 'SKILL.md');
      const external = path.join(ws, `${kind}-external.md`);
      fs.copyFileSync(target, external);
      fs.unlinkSync(target);
      if (!trySymlink(external, target)) return t.skip('symlinks unavailable');
      const r = resolver(['--check'], { cwd: ws });
      assert.equal(r.code, 3);
      assert.equal(r.out, '');
      assert.match(r.err, /must not be a symlink/);
    } finally {
      fs.rmSync(ws, { recursive: true, force: true });
    }
  }
});

test('a symlinked package directory leaving the repo is rejected', (t) => {
  const ws = workspace();
  try {
    const pkg = path.join(ws, 'mono', 'packages', 'alpha');
    fs.rmSync(pkg, { recursive: true });
    const outside = path.join(ws, 'outside');
    fs.mkdirSync(outside);
    if (!trySymlink(outside, pkg, 'dir')) return t.skip('symlinks unavailable');
    const r = resolver(['--check'], { cwd: ws });
    assert.equal(r.code, 3);
    assert.match(r.err, /escapes the repo/);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('a symlinked skills directory leaving the repo is rejected', (t) => {
  const ws = workspace();
  try {
    const dir = path.join(ws, 'repo-a', '.claude', 'skills', 'orion');
    const outside = path.join(ws, 'outside-skill');
    fs.cpSync(dir, outside, { recursive: true });
    fs.rmSync(dir, { recursive: true });
    if (!trySymlink(outside, dir, 'dir')) return t.skip('symlinks unavailable');
    const r = resolver(['--check'], { cwd: ws });
    assert.equal(r.code, 3);
    assert.match(r.err, /escapes repo|slug\/path mismatch|installed path/);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('brain paths cannot escape the workspace or the repo', () => {
  const cases = [
    ['    path: ./repo-a', '    path: ..', /escapes the workspace/],
    ['    path: ./repo-a', '    path: ../elsewhere', /escapes the workspace/],
    ['        path: packages/alpha\n', '        path: ../..\n', /escapes the repo/],
    ['        path: packages/beta\n', '        path: ../../repo-a\n', /escapes the repo/],
  ];
  for (const [from, to, expected] of cases) {
    const ws = workspace();
    try {
      mutate(ws, '.aipe/brain.yaml', from, to);
      const r = resolver(['--check'], { cwd: ws });
      assert.equal(r.code, 3, to);
      assert.match(r.err, expected);
    } finally {
      fs.rmSync(ws, { recursive: true, force: true });
    }
  }
});

test('registry path in an absolute location outside the workspace is rejected', withWs((ws) => {
  const abs = path.resolve(ws, '..', 'abs-outside');
  mutate(ws, '.aipe/brain.yaml', '    path: ./repo-a', `    path: ${JSON.stringify(abs)}`);
  const r = resolver(['--check'], { cwd: ws });
  assert.equal(r.code, 3);
  assert.match(r.err, /escapes the workspace|does not exist/);
}));

test('packages sharing one physical path are rejected', withWs((ws) => {
  mutate(ws, '.aipe/brain.yaml', 'path: packages/gamma', 'path: packages/beta');
  for (const args of [['--check'], ['--repo', 'mono', '--package', 'beta', '--role', 'dev']]) {
    const r = resolver(args, { cwd: ws });
    assert.equal(r.code, 3);
    assert.equal(r.out, '');
    assert.match(r.err, /share the same physical path/);
  }
}));

test('coordinator must match the brain exactly', () => {
  const block = '  - name: Lead\n    role: coordinator\n    repo: null\n    path: null\n';
  const mutations = [
    [(s) => s.replace(block, ''), /exactly one coordinator/],
    [(s) => s + block.replace('Lead', 'Second'), /exactly one coordinator/],
    [(s) => s.replace('  - name: Lead', '  - name: Other'), /differs from the brain/],
    [(s) => s.replace('    repo: null', '    repo: repo-a'), /repo: null/],
    [(s) => s.replace('    path: null', '    path: ./repo-a'), /path: null/],
  ];
  for (const [fn, expected] of mutations) {
    const ws = workspace();
    try {
      write(ws, '.aipe/personas.yaml', fn(read(ws, '.aipe/personas.yaml')));
      const r = resolver(['--check'], { cwd: ws });
      assert.equal(r.code, 3);
      assert.match(r.err, expected);
    } finally {
      fs.rmSync(ws, { recursive: true, force: true });
    }
  }
  const ws = workspace();
  try {
    mutate(ws, '.aipe/brain.yaml', 'coordinator: Lead', 'coordinator: Other');
    const r = resolver(['--check'], { cwd: ws });
    assert.equal(r.code, 3);
    assert.match(r.err, /differs from the brain/);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('a brain with zero or two coordinators is rejected', () => {
  for (const edit of [(s) => s.replace('  coordinator: Lead\n', ''), (s) => s.replace('  coordinator: Lead\n', '  coordinator: Lead\n  coordinator: Lead\n')]) {
    const ws = workspace();
    try {
      write(ws, '.aipe/brain.yaml', edit(read(ws, '.aipe/brain.yaml')));
      const r = resolver(['--check'], { cwd: ws });
      assert.equal(r.code, 3);
      assert.match(r.err, /exactly one context\.coordinator/);
    } finally {
      fs.rmSync(ws, { recursive: true, force: true });
    }
  }
});

test('unsupported YAML constructs and bad scalars are rejected', () => {
  for (const [from, to] of [
    ['    kind: web\n  - name: repo-b', '    kind: [web]\n  - name: repo-b'],
    ['path: ./repo-b', 'path:'],
    ['path: ./repo-b', 'path: "unterminated'],
  ]) {
    const ws = workspace();
    try {
      mutate(ws, '.aipe/brain.yaml', from, to);
      const r = resolver(['--check'], { cwd: ws });
      // brain.yaml only reads repo/package fields, so an unrelated `kind` is tolerated.
      if (from.includes('kind')) assert.equal(r.code, 0, r.err);
      else assert.equal(r.code, 3, to);
    } finally {
      fs.rmSync(ws, { recursive: true, force: true });
    }
  }
  const ws = workspace();
  try {
    mutate(ws, '.aipe/personas.yaml', 'repo: repo-b\n    path: ./repo-b/.claude/skills/lyra', 'repo: {x: 1}\n    path: ./repo-b/.claude/skills/lyra');
    assert.equal(resolver(['--check'], { cwd: ws }).code, 3);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('quoted scalars, comments and a duplicate field are handled', () => {
  const ws = workspace();
  try {
    mutate(ws, '.aipe/personas.yaml', 'name: Vega', 'name: Vega  # inline note');
    mutate(ws, '.aipe/personas.yaml', 'name: Orion', 'name: "Orion"');
    mutate(ws, '.aipe/personas.yaml', 'path: ./repo-a/.claude/skills/vega', "path: './repo-a/.claude/skills/vega'");
    const r = resolver(['--repo', 'repo-a', '--role', 'dev'], { cwd: ws });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json.persona, 'Orion');
    mutate(ws, '.aipe/personas.yaml', '    role: qa\n    repo: repo-a', '    role: qa\n    role: qa\n    repo: repo-a');
    const d = resolver(['--check'], { cwd: ws });
    assert.equal(d.code, 3);
    assert.match(d.err, /duplicate field/);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('unknown role and unknown repo in the registry are rejected', () => {
  for (const [from, to, expected] of [
    ['role: qa\n    repo: repo-b', 'role: designer\n    repo: repo-b', /unknown specialist role/],
    ['repo: repo-b\n    path: ./repo-b/.claude/skills/lyra', 'repo: ghost\n    path: ./repo-b/.claude/skills/lyra', /does not exist in brain\.yaml/],
  ]) {
    const ws = workspace();
    try {
      mutate(ws, '.aipe/personas.yaml', from, to);
      const r = resolver(['--check'], { cwd: ws });
      assert.equal(r.code, 3);
      assert.match(r.err, expected);
    } finally {
      fs.rmSync(ws, { recursive: true, force: true });
    }
  }
});

test('explicit --registry and --brain files are honoured', withWs((ws) => {
  const r = resolver(
    ['--workspace', ws, '--registry', path.join(ws, '.aipe', 'personas.yaml'), '--brain', path.join(ws, '.aipe', 'brain.yaml'), '--check'],
    { cwd: os.tmpdir() },
  );
  assert.equal(r.code, 0, r.err);
  const missing = resolver(['--workspace', ws, '--registry', path.join(ws, 'nope.yaml'), '--check'], { cwd: os.tmpdir() });
  assert.equal(missing.code, 3);
}));

// ---- slice 2: Cortex role (023 §3.9) ----
function addCortex(ws, { repoPersona = true, general = true } = {}) {
  const put = (rel, body) => { fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true }); write(ws, rel, body); };
  let yaml = 'personas:\n';
  if (repoPersona) {
    put('repo-a/.claude/skills/sage/SKILL.md', 'sage body\n');
    put('.aipex/personas/repo-a/sage/SKILL.md', 'sage body\n');
    yaml += '  - name: Sage\n    role: cortex\n    repo: repo-a\n    path: ./repo-a/.claude/skills/sage\n';
  }
  if (general) {
    put('.claude/skills/oracle/SKILL.md', 'oracle body\n');
    put('.aipex/personas/_general/oracle/SKILL.md', 'oracle body\n');
    yaml += '  - name: Oracle\n    role: cortex\n    repo: null\n    path: ./.claude/skills/oracle\n';
  }
  put('.aipex/personas.cortex.yaml', yaml);
}

test('Cortex: repo persona, general fallback and general without --repo', withWs((ws) => {
  addCortex(ws);
  const env = { AIPEX_WORKSPACE: ws };
  let r = resolver(['--repo', 'repo-a', '--role', 'cortex'], { cwd: ws, env });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([r.json.persona, r.json.role, r.json.repo, r.json.dispatchable], ['Sage', 'cortex', 'repo-a', true]);
  assert.deepEqual(r.json.warnings, []);
  assert.equal(r.json.reference_skill_path, fs.realpathSync(path.join(ws, '.aipex/personas/repo-a/sage/SKILL.md')));
  r = resolver(['--repo', 'repo-b', '--role', 'cortex'], { cwd: ws, env });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.persona, 'Oracle');
  assert.equal(r.json.repo, null);
  assert.equal(r.json.repo_path, null);
  assert.deepEqual(r.json.warnings.map((w) => w.id), ['CORTEX_GENERAL_FALLBACK']);
  r = resolver(['--role', 'cortex'], { cwd: ws, env });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.persona, 'Oracle');
  assert.deepEqual(r.json.warnings, []);
  r = resolver(['--persona', 'sage'], { cwd: ws, env });
  assert.equal(r.json.role, 'cortex');
}));

test('Cortex: no overlay or no match is NOT_FOUND (4); phase-1 roles are unaffected', withWs((ws) => {
  const env = { AIPEX_WORKSPACE: ws };
  assert.equal(resolver(['--repo', 'repo-a', '--role', 'cortex'], { cwd: ws, env }).code, 4);
  addCortex(ws, { general: false });
  assert.equal(resolver(['--repo', 'repo-b', '--role', 'cortex'], { cwd: ws, env }).code, 4);
  const r = resolver(['--repo', 'repo-a', '--role', 'dev'], { cwd: ws, env });
  assert.equal(r.code, 0);
  assert.deepEqual(r.json.warnings, []);
  assert.equal(r.json.persona, 'Orion');
  assert.equal(resolver(['--check'], { cwd: ws, env }).code, 0);
  assert.equal(resolver(['--repo', 'repo-a', '--role', 'cortex', '--package', 'x'], { cwd: ws, env }).code, 2);
}));

test('Cortex: overlay errors exit 3 (diverging copy, wrong role, unknown repo, duplicate, symlink)', withWs((ws) => {
  const env = { AIPEX_WORKSPACE: ws };
  const ask = () => resolver(['--role', 'cortex'], { cwd: ws, env });
  addCortex(ws);
  assert.equal(ask().code, 0);
  write(ws, '.aipex/personas/_general/oracle/SKILL.md', 'changed\n');
  assert.equal(ask().code, 3);
  write(ws, '.aipex/personas/_general/oracle/SKILL.md', 'oracle body\n');
  mutate(ws, '.aipex/personas.cortex.yaml', 'role: cortex\n    repo: repo-a', 'role: qa\n    repo: repo-a');
  assert.equal(ask().code, 3);
  mutate(ws, '.aipex/personas.cortex.yaml', 'role: qa\n    repo: repo-a', 'role: cortex\n    repo: nope');
  assert.equal(ask().code, 3);
  mutate(ws, '.aipex/personas.cortex.yaml', 'repo: nope', 'repo: repo-a');
  assert.equal(ask().code, 0);
  mutate(ws, '.aipex/personas.cortex.yaml', 'name: Oracle', 'name: sage');
  assert.equal(ask().code, 3, 'duplicate name');
  mutate(ws, '.aipex/personas.cortex.yaml', 'name: sage', 'name: Orion');
  assert.equal(ask().code, 3, 'name clashes with a specialist');
  mutate(ws, '.aipex/personas.cortex.yaml', 'name: Orion', 'name: Oracle');
  fs.rmSync(path.join(ws, '.aipex/personas/_general/oracle/SKILL.md'));
  if (trySymlink(path.join(ws, '.claude/skills/oracle/SKILL.md'), path.join(ws, '.aipex/personas/_general/oracle/SKILL.md'))) {
    assert.equal(ask().code, 3, 'reference copy symlink');
  }
}));
