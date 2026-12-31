import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { run, upsertBlock, stripBlock, MD_BEGIN, MD_END, SH_BEGIN } from "../install.mjs";
import { aipeDir, stateDir, wsPath, userPath, runtimeDir } from "../scripts/lib/paths.mjs";

// Nothing here may touch the real home, the real ~/.aipex or the real global git config.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "aipex-home-"));
process.env.HOME = process.env.USERPROFILE = fs.mkdtempSync(path.join(os.tmpdir(), "aipex-realhome-"));
process.env.AIPEX_HOME = HOME;
process.env.GIT_CONFIG_NOSYSTEM = "1";
process.env.GIT_CONFIG_GLOBAL = path.join(HOME, "gitconfig");
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, "");

function ws() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "aipex-"));
  fs.mkdirSync(path.join(d, ".aipe"));
  spawnSync("git", ["init", "-q"], { cwd: d });
  return d;
}
const q = () => { const l = []; return { l, log: (s) => l.push(s) }; };
const read = (d, f) => fs.readFileSync(path.join(d, f), "utf8");

test("block insert, replace, uninstall are idempotent", () => {
  let t = upsertBlock("hello\n", MD_BEGIN, MD_END, "A");
  assert.equal(upsertBlock(t, MD_BEGIN, MD_END, "A"), t);
  const t2 = upsertBlock(t, MD_BEGIN, MD_END, "B");
  assert.match(t2, /B/); assert.doesNotMatch(t2, /\nA\n/);
  assert.equal(t2.split(MD_BEGIN).length, 2);
  assert.equal(stripBlock(t2, MD_BEGIN, MD_END).trim(), "hello");
});

test("codex install writes AGENTS.md once, uninstall keeps user text", () => {
  const d = ws();
  fs.writeFileSync(path.join(d, "AGENTS.md"), "# mine\n");
  run(["--workspace", d, "--harness", "codex", "--lang", "en"], q().log);
  const a = read(d, "AGENTS.md");
  run(["--workspace", d, "--harness", "codex"], q().log);
  assert.equal(read(d, "AGENTS.md"), a);
  assert.ok(a.includes("# mine") && a.includes(MD_BEGIN));
  assert.ok(a.split("\n").length < 80);
  assert.ok(!a.includes("{{MOD_DIR}}"));
  run(["--workspace", d, "--harness", "codex", "--uninstall"], q().log);
  assert.equal(read(d, "AGENTS.md").trim(), "# mine");
});

test("gemini writes GEMINI.md", () => {
  const d = ws();
  run(["--workspace", d, "--harness", "gemini"], q().log);
  assert.ok(read(d, "GEMINI.md").includes(MD_BEGIN));
});

test("pre-commit hook appends without clobbering and uninstalls", () => {
  const d = ws();
  const hook = path.join(d, ".git", "hooks", "pre-commit");
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, "#!/bin/sh\necho existing\n");
  run(["--workspace", d, "--harness", "codex"], q().log);
  const h = fs.readFileSync(hook, "utf8");
  assert.ok(h.includes("echo existing") && h.includes(SH_BEGIN) && h.includes("pair-guard.mjs"));
  run(["--workspace", d, "--harness", "codex"], q().log);
  assert.equal(fs.readFileSync(hook, "utf8"), h);
  run(["--workspace", d, "--harness", "codex", "--uninstall"], q().log);
  const after = fs.readFileSync(hook, "utf8");
  assert.ok(after.includes("echo existing") && !after.includes(SH_BEGIN));
});

test("config created only if missing", () => {
  const d = ws();
  run(["--workspace", d, "--harness", "codex"], q().log);
  const f = wsPath(d, "config");
  assert.deepEqual(JSON.parse(fs.readFileSync(f, "utf8")).pairs, [["CLAUDE.md", "AGENTS.md"]]);
  fs.writeFileSync(f, "{\"x\":1}");
  run(["--workspace", d, "--harness", "codex"], q().log);
  assert.equal(fs.readFileSync(f, "utf8"), "{\"x\":1}");
});

test("--dry-run writes nothing and prints claude commands", () => {
  const d = ws();
  const { l, log } = q();
  run(["--workspace", d, "--harness", "claude,codex,gemini", "--dry-run"], log);
  assert.ok(!fs.existsSync(path.join(d, "AGENTS.md")));
  assert.ok(!fs.existsSync(path.join(d, "GEMINI.md")));
  assert.ok(!fs.existsSync(stateDir(d)));
  assert.ok(!fs.existsSync(path.join(d, ".git", "hooks", "pre-commit")));
  assert.ok(l.some((s) => s.includes("claude plugin marketplace add luiz-filipe-perez/aipex")));
  assert.ok(l.some((s) => s.includes("aipex@aipex")));
});

test("N1: the Claude install says the model guard turns on by itself after onboarding, en and pt", () => {
  for (const [lang, re] of [["en", /model guard turns on by itself/], ["pt", /guarda de modelo liga sozinha/]]) {
    const { l, log } = q();
    run(["--workspace", ws(), "--harness", "claude", "--dry-run", "--lang", lang], log);
    assert.ok(l.some((x) => re.test(x)), lang);
  }
  const { l, log } = q();
  run(["--workspace", ws(), "--harness", "codex", "--dry-run", "--lang", "en"], log);
  assert.ok(!l.some((x) => /model guard/.test(x)));
});

test("warns when .aipe is absent and does not create .aipe or .aipex", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "aipex-"));
  const { l, log } = q();
  run(["--workspace", d, "--harness", "codex", "--lang", "en"], log);
  assert.ok(l.some((s) => s.includes("AIPe workspace not found")));
  assert.ok(!fs.existsSync(aipeDir(d)) && !fs.existsSync(stateDir(d)));
});

test("I8: an unknown flag or a missing value fails with exit 2 and writes nothing", () => {
  const d = ws();
  assert.throws(() => run(["--workspace", d, "--harness", "codex", "--dryrun"], q().log), (e) => e.code === 2 && /--dryrun/.test(e.message));
  assert.throws(() => run(["--workspace", d, "--harness"], q().log), (e) => e.code === 2);
  assert.ok(!fs.existsSync(path.join(d, "AGENTS.md")));
  const r = spawnSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "install.mjs"), "--dryrun"], { encoding: "utf8" });
  assert.equal(r.status, 2);
});

test("B1: a global core.hooksPath is never written, install or uninstall; the line is printed", () => {
  const d = ws();
  const global = path.join(HOME, "global-hooks");
  fs.mkdirSync(global, { recursive: true });
  const orig = "#!/bin/sh\necho global\nexit 0\n";
  fs.writeFileSync(path.join(global, "pre-commit"), orig);
  fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, `[core]\n\thooksPath = ${global.replaceAll('\\', '/')}\n`);
  try {
    const { l, log } = q();
    run(["--workspace", d, "--harness", "codex", "--lang", "en"], log);
    assert.equal(fs.readFileSync(path.join(global, "pre-commit"), "utf8"), orig);
    assert.deepEqual(fs.readdirSync(global), ["pre-commit"]);
    assert.ok(!fs.existsSync(path.join(d, ".git", "hooks", "pre-commit")));
    assert.ok(l.some((s) => s.includes("left untouched") && s.includes("pair-guard.mjs")));
    run(["--workspace", d, "--harness", "codex", "--uninstall"], q().log);
    assert.equal(fs.readFileSync(path.join(global, "pre-commit"), "utf8"), orig);
  } finally { fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, ""); }
});

test("M6: the block goes before a top-level exit and uninstall restores the hook exactly", () => {
  const d = ws();
  const hook = path.join(d, ".git", "hooks", "pre-commit");
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  const orig = "#!/bin/sh\necho existing\nexit 0\n";
  fs.writeFileSync(hook, orig);
  run(["--workspace", d, "--harness", "codex"], q().log);
  const h = fs.readFileSync(hook, "utf8");
  assert.ok(h.indexOf(SH_BEGIN) < h.indexOf("exit 0"));
  run(["--workspace", d, "--harness", "codex", "--uninstall"], q().log);
  assert.equal(fs.readFileSync(hook, "utf8"), orig);
});

function hookWith(orig) {
  const d = ws();
  const hook = path.join(d, ".git", "hooks", "pre-commit");
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, orig);
  const go = () => run(["--workspace", d, "--harness", "codex"], q().log);
  return { d, hook, go, text: () => fs.readFileSync(hook, "utf8") };
}

test("M6b: indented exit 0 inside an if and a final exit 1: the block comes before every exit", () => {
  const orig = "#!/bin/sh\nif [ -n \"$X\" ]; then\n    exit 0\nfi\necho check\nexit 1\n";
  const h = hookWith(orig); h.go();
  const t = h.text();
  assert.ok(t.startsWith("#!/bin/sh\n\n" + SH_BEGIN));
  assert.ok(t.indexOf(SH_BEGIN) < t.indexOf("exit 0"));
  h.go(); assert.equal(h.text(), t, "second install changes nothing");
});

test("M6b: set -eu right after the shebang stays above the block", () => {
  const h = hookWith("#!/bin/sh\nset -eu\necho x\nexit 0\n"); h.go();
  assert.ok(h.text().startsWith("#!/bin/sh\nset -eu\n\n" + SH_BEGIN));
});

test("M6b: an old block at the end moves to the start; uninstall removes only the block", () => {
  const body = "g=old\nold";
  const orig = "#!/bin/sh\nif x; then\n    exit 0\nfi\nexit 1\n";
  const h = hookWith(orig + SH_BEGIN + "\n" + body + "\n# aipex:end\n");
  h.go();
  const t = h.text();
  assert.equal(t.split(SH_BEGIN).length, 2, "one block");
  assert.ok(t.startsWith("#!/bin/sh\n\n" + SH_BEGIN));
  assert.ok(!t.includes("g=old"));
  run(["--workspace", h.d, "--harness", "codex", "--uninstall"], q().log);
  assert.equal(h.text(), orig);
});

test("M6b: two old blocks (a duplicated hook) end as one block at the start; uninstall leaves none", () => {
  const orig = "#!/bin/sh\necho mine\nexit 0\n";
  const old = SH_BEGIN + "\ng=old\n# aipex:end\n";
  const h = hookWith("#!/bin/sh\n" + old + "echo mine\n" + old + "exit 0\n");
  h.go();
  const t = h.text();
  assert.equal(t.split(SH_BEGIN).length, 2, "one block");
  assert.ok(t.startsWith("#!/bin/sh\n\n" + SH_BEGIN));
  assert.ok(!t.includes("g=old"));
  run(["--workspace", h.d, "--harness", "codex", "--uninstall"], q().log);
  assert.ok(!h.text().includes(SH_BEGIN), "no block left");
  assert.equal(h.text(), orig);
});

test("M6: husky v9 (hooksPath .husky/_) gets the block in .husky/pre-commit", () => {
  const d = ws();
  fs.mkdirSync(path.join(d, ".husky", "_"), { recursive: true });
  spawnSync("git", ["config", "core.hooksPath", ".husky/_"], { cwd: d });
  run(["--workspace", d, "--harness", "codex"], q().log);
  assert.ok(read(d, ".husky/pre-commit").includes(SH_BEGIN));
  assert.ok(!fs.existsSync(path.join(d, ".husky", "_", "pre-commit")));
});

test("I4: hook and AGENTS.md carry no absolute path of this clone; the runtime is copied", () => {
  const d = ws();
  run(["--workspace", d, "--harness", "codex"], q().log);
  const modDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const hook = read(d, ".git/hooks/pre-commit");
  assert.ok(!hook.includes(modDir) && !read(d, "AGENTS.md").includes(modDir));
  assert.ok(hook.includes("AIPEX_HOME") && hook.includes("guard not found"));
  const VERSION = JSON.parse(fs.readFileSync(path.join(modDir, "package.json"), "utf8")).version;
  assert.ok(fs.existsSync(path.join(HOME, "runtime", VERSION, "scripts", "pair-guard.mjs")));
  const hookPath = path.join(d, ".git", "hooks", "pre-commit");
  const r = spawnSync("sh", [hookPath], { cwd: d, encoding: "utf8", env: process.env });
  assert.equal(r.status, 0, r.stderr);
  fs.rmSync(path.join(HOME, "runtime"), { recursive: true });
  const r2 = spawnSync("sh", [hookPath], { cwd: d, encoding: "utf8", env: process.env });
  assert.equal(r2.status, 0);
  assert.match(r2.stderr, /guard not found/);
});

test("M4/M5: uninstall restores the file, drops empty files, gemini does not write AGENTS.md", () => {
  const d = ws();
  fs.writeFileSync(path.join(d, "AGENTS.md"), "# user text\n");
  run(["--workspace", d, "--harness", "codex,gemini"], q().log);
  run(["--workspace", d, "--harness", "codex,gemini", "--uninstall"], q().log);
  assert.equal(read(d, "AGENTS.md"), "# user text\n");
  assert.ok(!fs.existsSync(path.join(d, "GEMINI.md")));
  const e = ws();
  run(["--workspace", e, "--harness", "gemini"], q().log);
  assert.ok(!fs.existsSync(path.join(e, "AGENTS.md")));
});

// ---- Slice 0: layout step, manifests, --purge (015 §5, 021 §3.3) ----
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const json = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
function tree(dir) {
  const out = {};
  const walk = (p) => {
    for (const n of fs.readdirSync(p)) {
      const f = path.join(p, n);
      const st = fs.lstatSync(f);
      if (st.isDirectory()) { out[path.relative(dir, f) + "/"] = "dir"; walk(f); }
      else out[path.relative(dir, f)] = `${sha(fs.readFileSync(f))}:${st.mtimeMs}`;
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}

test("install stamps layout 1, writes workspace.json, the .gitignore block and both manifests", () => {
  const d = ws();
  fs.mkdirSync(stateDir(d), { recursive: true });
  fs.writeFileSync(wsPath(d, "gitignore"), "mine.txt\n");
  run(["--workspace", d, "--harness", "codex"], q().log);
  assert.equal(json(wsPath(d, "layout")).layout, 1);
  assert.equal(json(userPath(process.env, "layout")).layout, 1);
  const w = json(wsPath(d, "workspace"));
  assert.equal(w.schema, "aipex/workspace/1");
  assert.match(w.id, /^[0-9a-f-]{36}$/);
  const gi = read(d, ".aipex/.gitignore");
  assert.ok(gi.startsWith("mine.txt\n") && gi.includes(SH_BEGIN) && gi.split("\n").includes("roles/"));
  const m = json(wsPath(d, "manifest"));
  assert.equal(m.schema, "aipex/manifest/1");
  assert.equal(m.version, VERSION);
  assert.deepEqual(m.harnesses, ["codex"]);
  const by = Object.fromEntries(m.files.map((f) => [f.path, f]));
  assert.equal(by["AGENTS.md"].kind, "block");
  assert.equal(by[".aipex/config.json"].kind, "created");
  assert.equal(by[".aipex/config.json"].sha256, sha(fs.readFileSync(wsPath(d, "config"))));
  assert.equal(by[".aipex/workspace.json"].kind, "created");
  assert.equal(by[".aipex/.gitignore"].kind, "block");
  for (const f of m.files) assert.match(f.sha256, /^[0-9a-f]{64}$/);
  const rm = json(path.join(runtimeDir(process.env, VERSION), "manifest.json"));
  assert.equal(rm.schema, "aipex/manifest/1");
  const pg = rm.files.find((f) => f.path === "scripts/pair-guard.mjs");
  assert.equal(pg.kind, "runtime");
  assert.equal(pg.sha256, sha(fs.readFileSync(path.join(runtimeDir(process.env, VERSION), "scripts", "pair-guard.mjs"))));
});

test("second install run changes no file and no mtime (workspace, runtime, manifests)", () => {
  const d = ws();
  run(["--workspace", d, "--harness", "codex,gemini"], q().log);
  const before = [tree(d), tree(runtimeDir(process.env, VERSION)), tree(path.join(HOME, "state"))];
  run(["--workspace", d, "--harness", "codex,gemini"], q().log);
  assert.deepEqual([tree(d), tree(runtimeDir(process.env, VERSION)), tree(path.join(HOME, "state"))], before);
});

test("a phase-1 workspace upgrades through install: config kept, layout and .gitignore added", () => {
  const d = ws();
  fs.mkdirSync(stateDir(d), { recursive: true });
  fs.writeFileSync(wsPath(d, "config"), "{\"pairs\":[[\"a.md\",\"b.md\"]]}\n");
  run(["--workspace", d, "--harness", "codex"], q().log);
  assert.equal(read(d, ".aipex/config.json"), "{\"pairs\":[[\"a.md\",\"b.md\"]]}\n");
  assert.equal(json(wsPath(d, "layout")).layout, 1);
  assert.ok(!json(wsPath(d, "manifest")).files.some((f) => f.path === ".aipex/config.json"), "a config the installer did not create is not listed");
});

test("plain folder: no .aipex, but the user tree gets layout.json", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "aipex-home-"));
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "aipex-"));
  const r = spawnSync(process.execPath, [path.join(ROOT, "install.mjs"), "--workspace", d, "--harness", "codex"],
    { encoding: "utf8", env: { ...process.env, AIPEX_HOME: home } });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(stateDir(d)) && !fs.existsSync(aipeDir(d)));
  assert.equal(json(path.join(home, "layout.json")).layout, 1);
  assert.ok(fs.existsSync(path.join(runtimeDir({ AIPEX_HOME: home }, VERSION), "manifest.json")));
});

test("--dry-run writes nothing anywhere: workspace, HOME and AIPEX_HOME", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "aipex-home-"));
  const d = ws();
  const snap = () => [tree(d), tree(home), tree(process.env.HOME)];
  const before = snap();
  for (const extra of [[], ["--uninstall"], ["--uninstall", "--purge"]]) {
    const r = spawnSync(process.execPath, [path.join(ROOT, "install.mjs"), "--workspace", d, "--harness", "codex,gemini", "--dry-run", ...extra],
      { encoding: "utf8", env: { ...process.env, AIPEX_HOME: home } });
    assert.equal(r.status, 0, r.stderr);
  }
  assert.deepEqual(snap(), before);
});

test("--uninstall removes this version's runtime by its manifest, keeps .aipex/ and logs the kept config", () => {
  const prevHome = process.env.AIPEX_HOME;
  process.env.AIPEX_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "aipex-uninst-"));
  try {
    const d = ws();
    run(["--workspace", d, "--harness", "codex", "--lang", "en"], q().log);
    const rt = runtimeDir(process.env, VERSION);
    fs.writeFileSync(path.join(rt, "user-note.txt"), "mine\n");
    const keep = tree(stateDir(d));
    delete keep["native-ownership.json"]; // F3: the install wrote native skill files; the uninstall removes them and the empty manifest with them
    const { l, log } = q();
    run(["--workspace", d, "--harness", "codex", "--uninstall", "--lang", "en"], log);
    assert.deepEqual(fs.readdirSync(rt), ["user-note.txt"], "only unlisted files survive");
    fs.rmSync(path.join(rt, "user-note.txt"));
    assert.deepEqual(tree(stateDir(d)), keep);
    assert.ok(l.some((s) => s.includes("kept") && s.includes("config.json")));
  } finally {
    process.env.AIPEX_HOME = prevHome;
  }
});

test("--uninstall --purge removes only unmodified manifest files, then the manifest; keeps edits, journal and unlisted files", () => {
  const d = ws();
  run(["--workspace", d, "--harness", "codex"], q().log);
  fs.mkdirSync(wsPath(d, "roles"), { recursive: true });
  fs.writeFileSync(path.join(wsPath(d, "roles"), "x.json"), "{}");
  run(["--workspace", d, "--harness", "codex", "--uninstall", "--purge"], q().log);
  assert.ok(!fs.existsSync(wsPath(d, "config")) && !fs.existsSync(wsPath(d, "workspace")) && !fs.existsSync(wsPath(d, "manifest")));
  assert.ok(fs.existsSync(wsPath(d, "journal")) && fs.existsSync(wsPath(d, "layout")));
  assert.ok(fs.existsSync(path.join(wsPath(d, "roles"), "x.json")));
  const e = ws();
  run(["--workspace", e, "--harness", "codex"], q().log);
  fs.writeFileSync(wsPath(e, "config"), "{\"pairs\":[]}\n");
  const { l, log } = q();
  run(["--workspace", e, "--harness", "codex", "--uninstall", "--purge", "--lang", "en"], log);
  assert.equal(read(e, ".aipex/config.json"), "{\"pairs\":[]}\n");
  assert.ok(l.some((s) => s.includes("kept") && s.includes("config.json") && s.includes("edited")));
  assert.ok(!fs.existsSync(wsPath(e, "manifest")));
});

test("--purge never follows a manifest entry outside the workspace or into .aipe/", () => {
  const d = ws();
  run(["--workspace", d, "--harness", "codex"], q().log);
  const outside = path.join(path.dirname(d), `outside-${path.basename(d)}.txt`);
  fs.writeFileSync(outside, "keep\n");
  fs.writeFileSync(path.join(aipeDir(d), "brain.yaml"), "keep\n");
  const m = json(wsPath(d, "manifest"));
  m.files.push({ path: path.relative(d, outside), kind: "created", sha256: sha("keep\n") });
  m.files.push({ path: outside, kind: "created", sha256: sha("keep\n") });
  m.files.push({ path: ".aipe/brain.yaml", kind: "created", sha256: sha("keep\n") });
  m.files.push({ path: ".aipex/journal.jsonl", kind: "created", sha256: sha(fs.readFileSync(wsPath(d, "journal"))) });
  fs.writeFileSync(wsPath(d, "manifest"), JSON.stringify(m));
  run(["--workspace", d, "--harness", "codex", "--uninstall", "--purge"], q().log);
  assert.equal(fs.readFileSync(outside, "utf8"), "keep\n");
  assert.equal(read(d, ".aipe/brain.yaml"), "keep\n");
  assert.ok(fs.existsSync(wsPath(d, "journal")));
});

test("--purge alone is a usage error; aipex migrate is dispatched", () => {
  const d = ws();
  assert.throws(() => run(["--workspace", d, "--purge"], q().log), (e) => e.code === 2);
  const r = spawnSync(process.execPath, [path.join(ROOT, "install.mjs"), "migrate", "--workspace", d, "--dry-run"],
    { encoding: "utf8", env: { ...process.env, AIPEX_LANG: "en" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /layout\.json/);
  assert.ok(!fs.existsSync(stateDir(d)));
});

test("--uninstall --dry-run does not promise deleting runtimeDir when another workspace still holds a pin", () => {
  const prevHome = process.env.AIPEX_HOME;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "aipex-dry-pin-"));
  process.env.AIPEX_HOME = home;
  try {
    const w1 = ws();
    const w2 = ws();
    run(["--workspace", w1, "--harness", "codex", "--lang", "en"], q().log);
    run(["--workspace", w2, "--harness", "codex", "--lang", "en"], q().log);
    const rt = runtimeDir(process.env, VERSION);
    const { l, log } = q();
    run(["--workspace", w1, "--harness", "codex", "--uninstall", "--dry-run", "--lang", "en"], log);
    assert.ok(!l.some((s) => s.includes(rt) && s.includes("delete")), "should not promise deleting runtimeDir");
    assert.ok(fs.existsSync(rt));
    run(["--workspace", w2, "--harness", "codex", "--uninstall", "--lang", "en"], q().log);
    const { l: l2, log: log2 } = q();
    run(["--workspace", w1, "--harness", "codex", "--uninstall", "--dry-run", "--lang", "en"], log2);
    assert.ok(l2.some((s) => s.includes(rt) && s.includes("would delete")), "should promise deleting runtimeDir when last pin");
  } finally {
    process.env.AIPEX_HOME = prevHome;
  }
});
