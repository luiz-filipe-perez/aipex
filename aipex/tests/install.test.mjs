import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { run, upsertBlock, stripBlock, MD_BEGIN, MD_END, SH_BEGIN } from "../install.mjs";
import { aipeDir, stateDir, wsPath } from "../scripts/lib/paths.mjs";

// Nothing here may touch the real ~/.aipex or the real global git config.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "aipex-home-"));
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
  fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, `[core]\n\thooksPath = ${global}\n`);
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
  assert.ok(fs.existsSync(path.join(HOME, "runtime", "0.1.0", "scripts", "pair-guard.mjs")));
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
