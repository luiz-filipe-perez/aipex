// Spec 008 shim amendment: --install writes <bin>/aipex, reports PATH, never touches a shell profile.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { run } from "../install.mjs";

const INSTALL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "install.mjs");
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
function sandbox(bin = "bin dir's") {
  const home = tmp("aipex-shimhome-");
  const ws = tmp("aipex-shimws-");
  const binDir = path.join(home, bin);
  fs.writeFileSync(path.join(home, ".bashrc"), "# mine\n");
  const env = { HOME: home, USERPROFILE: home, AIPEX_HOME: path.join(home, ".aipex"), AIPEX_BIN_DIR: binDir, AIPEX_LANG: "en" };
  const go = (args, pathEnv) => {
    const saved = { ...process.env };
    Object.assign(process.env, env, { PATH: pathEnv ?? saved.PATH });
    const l = [];
    try { const code = run(["--workspace", ws, "--harness", "codex", ...args], (s) => l.push(s)); return { code, out: l.join("\n") }; }
    finally { for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); }
  };
  return { home, ws, binDir, shim: path.join(binDir, "aipex"), env, go };
}

test("--install writes an executable shim that runs install.mjs; second run unchanged", () => {
  const s = sandbox();
  const r = s.go(["--install"], "/usr/bin:/bin");
  assert.equal(r.code, 0);
  assert.ok(fs.statSync(s.shim).mode & 0o100);
  const run1 = spawnSync(s.shim, ["--help"], { encoding: "utf8", env: { ...process.env, ...s.env } });
  assert.equal(run1.status, 0, run1.stderr);
  assert.match(run1.stdout, /status/);
  assert.match(s.go(["--install"], "/usr/bin:/bin").out, /shim: unchanged/);
});

test("PATH: ok when bin dir is on PATH, missing (with the export line) otherwise; empty PATH is missing", () => {
  const s = sandbox();
  assert.match(s.go(["--install"], `/usr/bin${path.delimiter}${s.binDir}`).out, /PATH: ok/);
  const m = s.go(["--install"], "/usr/bin").out;
  assert.match(m, /PATH: missing/);
  assert.ok(m.includes(`export PATH="$HOME/bin dir's:$PATH"`), m);
  assert.match(s.go(["--install"], "").out, /PATH: missing/);
  assert.match(s.go(["--install"], `${path.delimiter}rel/path`).out, /PATH: missing/);
});

test("PATH ok through a symlinked entry", () => {
  const s = sandbox();
  fs.mkdirSync(s.binDir, { recursive: true });
  const link = path.join(s.home, "link");
  fs.symlinkSync(s.binDir, link);
  assert.match(s.go(["--install"], link).out, /PATH: ok/);
});

test("a foreign file, a symlink and a dangling symlink are never overwritten", () => {
  const s = sandbox();
  fs.mkdirSync(s.binDir, { recursive: true });
  fs.writeFileSync(s.shim, "#!/bin/sh\necho other\n");
  assert.match(s.go(["--install"]).out, /not an AIPEx shim/);
  assert.equal(fs.readFileSync(s.shim, "utf8"), "#!/bin/sh\necho other\n");
  s.go(["--uninstall"]);
  assert.ok(fs.existsSync(s.shim), "uninstall must keep a foreign file");
  for (const t of [path.join(s.home, "real"), path.join(s.home, "nowhere")]) {
    fs.rmSync(s.shim);
    fs.writeFileSync(path.join(s.home, "real"), "keep");
    fs.symlinkSync(t, s.shim);
    s.go(["--install"]);
    assert.ok(fs.lstatSync(s.shim).isSymbolicLink());
    assert.equal(fs.readFileSync(path.join(s.home, "real"), "utf8"), "keep");
    s.go(["--uninstall"]);
    assert.ok(fs.lstatSync(s.shim).isSymbolicLink());
  }
});

test("--dry-run writes nothing; plain install writes no shim; --uninstall removes only ours, keeps bin dir", () => {
  const s = sandbox();
  s.go(["--install", "--dry-run"]);
  assert.ok(!fs.existsSync(s.binDir));
  s.go([]);
  assert.ok(!fs.existsSync(s.binDir));
  s.go(["--install"]);
  assert.ok(fs.existsSync(s.shim));
  s.go(["--uninstall"]);
  assert.ok(!fs.existsSync(s.shim) && fs.existsSync(s.binDir));
});

test("no shell profile is touched, and --install with --uninstall is a usage error", () => {
  const s = sandbox();
  s.go(["--install"], "/usr/bin");
  assert.equal(fs.readFileSync(path.join(s.home, ".bashrc"), "utf8"), "# mine\n");
  assert.deepEqual(fs.readdirSync(s.home).filter((f) => f.startsWith(".")).sort().filter((f) => f !== ".aipex"), [".bashrc"]);
  const r = spawnSync("node", [INSTALL, "--install", "--uninstall", "--workspace", s.ws], { encoding: "utf8", env: { ...process.env, ...s.env } });
  assert.equal(r.status, 2);
});
