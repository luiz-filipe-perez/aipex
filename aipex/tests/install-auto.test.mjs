import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run, detectHarnesses, UsageError, MD_BEGIN } from "../install.mjs";

// Invented markers in temp dirs only: the real home, PATH and ~/.aipex are never read or written.
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const HOME = tmp("aipex-auto-home-");
const EMPTY_BIN = tmp("aipex-auto-bin-");
process.env.HOME = process.env.USERPROFILE = HOME;
process.env.AIPEX_HOME = tmp("aipex-auto-state-");
process.env.PATH = EMPTY_BIN;
const q = () => { const l = []; return { l, log: (s) => l.push(s) }; };
const ws = () => tmp("aipex-auto-ws-");
const env = (extra = {}) => ({ HOME, PATH: EMPTY_BIN, ...extra });
const names = (r) => r.map((x) => x.harness);

test("auto: no marker anywhere finds nothing", () => {
  assert.deepEqual(detectHarnesses(ws(), env()), []);
});

test("auto: workspace folder, home folder and PATH are markers, each with its reason", () => {
  const w = ws();
  fs.mkdirSync(path.join(w, ".codex"));
  assert.deepEqual(detectHarnesses(w, env()), [{ harness: "codex", why: "workspace .codex" }]);
  const h = tmp("aipex-auto-h2-");
  fs.mkdirSync(path.join(h, ".gemini"));
  assert.deepEqual(detectHarnesses(ws(), env({ HOME: h })), [{ harness: "gemini", why: "~/.gemini" }]);
  const bin = tmp("aipex-auto-b2-");
  fs.writeFileSync(path.join(bin, "claude"), "");
  fs.mkdirSync(path.join(bin, "codex")); // a folder named like a CLI is not a CLI
  assert.deepEqual(detectHarnesses(ws(), env({ PATH: bin })), [{ harness: "claude", why: "PATH claude" }]);
});

test("auto: AGENTS.md and GEMINI.md are not markers", () => {
  const w = ws();
  fs.writeFileSync(path.join(w, "AGENTS.md"), "x");
  fs.writeFileSync(path.join(w, "GEMINI.md"), "x");
  assert.deepEqual(detectHarnesses(w, env()), []);
});

test("auto: zero detected is a usage error (exit 2), never a silent claude", () => {
  const w = ws();
  const { l, log } = q();
  assert.throws(() => run(["--workspace", w, "--harness", "auto", "--lang", "en"], log),
    (e) => e instanceof UsageError && e.code === 2 && /--harness/.test(e.message));
  assert.deepEqual(l, []);
  assert.deepEqual(fs.readdirSync(w), []);
});

test("auto: installs only what it found and says why; explicit names still work and merge", () => {
  const w = ws();
  fs.mkdirSync(path.join(w, ".codex"));
  const a = q();
  run(["--workspace", w, "--harness", "auto", "--lang", "en"], a.log);
  assert.ok(a.l.includes("auto: codex (workspace .codex)"));
  assert.ok(fs.readFileSync(path.join(w, "AGENTS.md"), "utf8").includes(MD_BEGIN));
  assert.ok(!fs.existsSync(path.join(w, "GEMINI.md")));
  assert.ok(!a.l.some((s) => /claude/.test(s) && !s.startsWith("auto:")));
  const b = q();
  run(["--workspace", w, "--harness", "auto,gemini", "--lang", "en"], b.log);
  assert.ok(fs.readFileSync(path.join(w, "GEMINI.md"), "utf8").includes(MD_BEGIN));
});

test("auto: explicit --harness without auto is unchanged (default claude, Phase 1 scripts)", () => {
  const w = ws();
  const a = q();
  run(["--workspace", w, "--dry-run", "--lang", "en"], a.log);
  assert.ok(a.l.some((s) => s.includes("claude plugin")));
  assert.ok(!a.l.some((s) => s.startsWith("auto:")));
});
