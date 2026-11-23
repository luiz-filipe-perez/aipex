import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { run, upsertBlock, stripBlock, MD_BEGIN, MD_END, SH_BEGIN } from "../install.mjs";

function ws() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "aipe-mod-"));
  fs.mkdirSync(path.join(d, ".aipe"));
  spawnSync("git", ["init", "-q"], { cwd: d });
  spawnSync("git", ["config", "core.hooksPath", ".git/hooks"], { cwd: d }); // isolate from any global hooksPath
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
  const f = path.join(d, ".aipe", "mod", "config.json");
  assert.ok(JSON.parse(fs.readFileSync(f, "utf8"))._comment);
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
  assert.ok(!fs.existsSync(path.join(d, ".aipe", "mod")));
  assert.ok(!fs.existsSync(path.join(d, ".git", "hooks", "pre-commit")));
  assert.ok(l.some((s) => s.includes("claude plugin marketplace add")));
});

test("warns when .aipe is absent", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "aipe-mod-"));
  const { l, log } = q();
  run(["--workspace", d, "--harness", "codex", "--lang", "en"], log);
  assert.ok(l.some((s) => s.includes("AIPe workspace not found")));
});
