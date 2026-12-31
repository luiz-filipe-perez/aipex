// Spec 020 §3.3: the shared contract suite, run over every harness in the adapter table (the Tier 1 harnesses that ship),
// with invented homes and workspaces. A harness added to the table without passing this suite fails here.
// Also: the table itself (usage: none, compat row 9) and the golden install output taken before the table dispatch
// existed (slice 9 safety net: the refactor must not silently stop writing a file for one harness).
// `AIPEX_UPDATE_GOLDEN=1 node --test tests/harness-contract.test.mjs` rewrites the golden file; review the diff.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { run, MD_BEGIN, SH_BEGIN } from "../install.mjs";
import { ADAPTERS, USAGE_VALUES, nativeAdapterProblems, validateAdapter } from "../scripts/lib/harness-adapters.mjs";
import { installJsonItem, installOwnedFile, removeJsonItem, removeOwnedFile } from "../scripts/lib/adapter-files.mjs";
import { cli as routeCli } from "../scripts/route.mjs";
import { run as resolveRun } from "../scripts/lib/resolve-core.mjs";
import { setup } from "./config-fixture.mjs";
import { skipWin, WIN, sysPath } from './_platform.mjs';
const WHY_GOLDEN = 'the golden hashes were taken on POSIX paths; Windows writes other separators into the same files';
const WHY_SH = 'the fake CLI is a POSIX sh script; Windows cannot run it, so this path is not exercised there';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GOLDEN = path.join(ROOT, "tests", "fixtures", "harness-golden.json");
const real = (p) => fs.realpathSync(p);

// Invented home, a PATH with git and no real harness binary, a fixed clock: nothing real is touched.
const HOME = real(fs.mkdtempSync(path.join(os.tmpdir(), "aipex-hc-home-")));
const BIN = real(fs.mkdtempSync(path.join(os.tmpdir(), "aipex-hc-bin-")));
const gitBin = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
// The golden pins the install output of an untagged checkout. `gitOrigin` asks git for a `aipex-v*` tag on HEAD, so a checkout made at a
// release tag (or any place where that tag points at HEAD) would print `marketplace add ...#aipex-vX.Y.Z`. This wrapper answers "no tag"
// to that one question and passes everything else through, so the result does not depend on where or how the checkout was made.
const gitShim = path.join(BIN, "git");
fs.writeFileSync(gitShim, `#!/bin/sh\ncase " $* " in *" tag --points-at "*) exit 0;; esac\nexec "${gitBin}" "$@"\n`, { mode: 0o755 });
Object.assign(process.env, {
  HOME, USERPROFILE: HOME, AIPEX_HOME: path.join(HOME, ".aipex"), PATH: WIN ? sysPath() : BIN,
  GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(HOME, "gitconfig"), AIPEX_NOW: "2026-11-24T12:00:00Z", AIPEX_LANG: "en",
});
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, "");

const q = () => { const l = []; return { l, log: (s) => l.push(s) }; };
function fresh({ aipe = true, git = true, seed = true } = {}) {
  const d = real(fs.mkdtempSync(path.join(os.tmpdir(), "aipex-hc-ws-")));
  if (aipe) fs.mkdirSync(path.join(d, ".aipe"));
  if (git) spawnSync("git", ["init", "-q"], { cwd: d });
  if (seed && git) {
    fs.mkdirSync(path.join(d, ".git", "hooks"), { recursive: true });
    fs.writeFileSync(path.join(d, ".git", "hooks", "pre-commit"), "#!/bin/sh\necho mine-hook\n");
  }
  if (seed) { fs.writeFileSync(path.join(d, "AGENTS.md"), "# mine agents\n"); fs.writeFileSync(path.join(d, "GEMINI.md"), "# mine gemini\n"); }
  return d;
}
function wipeHome() { fs.rmSync(process.env.AIPEX_HOME, { recursive: true, force: true }); }

function walk(base, rel = "") {
  const p = path.join(base, rel);
  if (!fs.existsSync(p)) return [];
  if (!fs.statSync(p).isDirectory()) return [rel];
  return fs.readdirSync(p).sort().flatMap((n) => walk(base, rel ? `${rel}/${n}` : n));
}
const norm = (text, ws) => text
  .replace(/("path": "\.aipex\/workspace\.json",\s*"kind": "created",\s*"sha256": ")[0-9a-f]{64}/g, "$1<random>")
  .replace(/m-\d{8}T\d+Z-[0-9a-f]+/g, "m-<id>")
  .replaceAll(ws, "<ws>").replaceAll(HOME, "<home>")
  .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "<ts>")
  .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<uuid>");
/** Every file the install left in the workspace and in the user tree (runtime copy and git internals excluded). */
function snapshot(ws) {
  const out = {};
  const add = (base, label, skip) => {
    for (const rel of walk(base)) {
      const posix = rel.split(path.sep).join("/");
      if (skip(posix)) continue;
      // journals, migration reports and the runtime manifest (hashes of scripts that change every slice): only presence is pinned
      const text = /journal\.jsonl$|report\.json$|^runtime\/.*manifest\.json$/.test(posix) ? "<volatile>" : norm(fs.readFileSync(path.join(base, rel), "utf8"), ws);
      out[norm(`${label}/${posix}`, ws)] = crypto.createHash("sha256").update(text).digest("hex");
    }
  };
  add(ws, "ws", (p) => p.startsWith(".git/") && p !== ".git/hooks/pre-commit");
  add(process.env.AIPEX_HOME, "home", (p) => p.startsWith("runtime/") && !p.endsWith("/manifest.json"));
  return out;
}

const NAMES = Object.keys(ADAPTERS);
const argsFor = (d, h, extra = []) => ["--workspace", d, "--harness", h, ...extra];

test("046 F2: native adapter records are proof-gated, whole-file or array-item owned, and retain Markdown fallback", () => {
  const verification = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts", "data", "harness-verification.json"), "utf8")).parity;
  assert.deepEqual(nativeAdapterProblems(ADAPTERS, verification), []);
  for (const harness of ["codex", "gemini"]) {
    const adapter = ADAPTERS[harness];
    assert.deepEqual(adapter.fallback, { kind: "markdown", file: adapter.install.file });
    assert.equal(adapter.preToolHook, false, `${harness} hook stays F4`);
    assert.equal(adapter.sessionStart, harness === "gemini", `${harness} session start follows a real fired-hook record (F4 part 2: only Gemini has one)`);
    for (const native of Object.values(adapter.native)) {
      assert.equal(verification.harnesses[harness].fields[native.proof].status, "native", `${harness} ${native.proof}`);
      assert.ok(native.path.startsWith("."));
      assert.ok(["file", "item"].includes(native.ownership.mode));
      assert.ok(native.manualTrust.en && native.manualTrust.pt && native.manualTrust.es);
    }
  }
  assert.equal(ADAPTERS.codex.native.hooks.path, ".codex/hooks.json");
  assert.equal(ADAPTERS.gemini.native.hooks.path, ".gemini/settings.json");
  assert.ok(!Object.values(ADAPTERS.codex.native).some((x) => x.proof === "agents.model"), "unknown proof keeps fallback only");
});

test("046 F2: a native record without a matching proof fails closed", () => {
  const verification = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts", "data", "harness-verification.json"), "utf8")).parity;
  const adapters = structuredClone(ADAPTERS);
  adapters.codex.native.hooks.proof = "agents.model";
  assert.ok(nativeAdapterProblems(adapters, verification).some((x) => /codex.*agents\.model/.test(x)));
});

test("046 F2: dry-run is byte-clean in a temporary HOME for Claude, Codex, and Gemini", () => {
  for (const harness of ["claude", "codex", "gemini"]) {
    wipeHome(); const ws = fresh(); const before = snapshot(ws); const { l, log } = q();
    assert.equal(run(argsFor(ws, harness, ["--dry-run"]), log), 0, harness);
    assert.deepEqual(snapshot(ws), before, harness);
    assert.ok(l.some((line) => line.startsWith("[dry-run]")), harness);
    for (const nativeDir of [".codex", ".gemini", ".agents"]) assert.ok(!fs.existsSync(path.join(ws, nativeDir)), `${harness}: ${nativeDir}`);
  }
});

test("046 F2: real install, install again and uninstall in a temporary HOME leave the exact bytes for Claude, Codex and Gemini", () => {
  for (const harness of ["claude", "codex", "gemini"]) {
    wipeHome(); const ws = fresh();
    const mine = { "AGENTS.md": "# mine agents\n", "GEMINI.md": "# mine gemini\n", ".git/hooks/pre-commit": "#!/bin/sh\necho mine-hook\n" };
    const bytes = () => Object.fromEntries(Object.keys(mine).map((f) => [f, fs.readFileSync(path.join(ws, f), "utf8")]));
    assert.deepEqual(bytes(), mine);
    assert.equal(run(argsFor(ws, harness), q().log), 0, harness);
    const once = snapshot(ws);
    assert.equal(run(argsFor(ws, harness), q().log), 0, harness);
    assert.deepEqual(snapshot(ws), once, `${harness}: second install changes no byte`);
    // The native layer, with the paths the registry proved, on top of the user's own files.
    const a = ADAPTERS[harness]; const hooks = a.native.hooks; const own = { agents: a.native.agents, skills: a.native.skills };
    if (hooks) {
      const user = '{\n    "theme": "dark"\n}\n'; fs.mkdirSync(path.dirname(path.join(ws, hooks.path)), { recursive: true }); fs.writeFileSync(path.join(ws, hooks.path), user);
      const item = { id: "t.guard", at: ["hooks", "PreToolUse"], item: { matcher: "Bash", hooks: [{ type: "command", command: "aipex guard" }] } };
      installJsonItem(ws, hooks.path, item); const withHook = snapshot(ws); installJsonItem(ws, hooks.path, item);
      assert.deepEqual(snapshot(ws), withHook, `${harness}: native hook, second install`);
      assert.notEqual(fs.readFileSync(path.join(ws, hooks.path), "utf8"), user);
      removeJsonItem(ws, hooks.path, item);
      assert.equal(fs.readFileSync(path.join(ws, hooks.path), "utf8"), user, `${harness}: native hook, uninstall restores the bytes`);
      fs.rmSync(path.join(ws, hooks.path));
    }
    for (const [name, d] of Object.entries(own)) {
      if (!d) continue;
      const rel = d.path.replace("<name>", "demo"); installOwnedFile(ws, rel, `owned ${name}\n`); installOwnedFile(ws, rel, `owned ${name}\n`);
      assert.equal(fs.readFileSync(path.join(ws, rel), "utf8"), `owned ${name}\n`);
      removeOwnedFile(ws, rel); assert.ok(!fs.existsSync(path.join(ws, rel)), `${harness}: ${name} removed`);
    }
    assert.equal(run(argsFor(ws, harness, ["--uninstall"]), q().log), 0, harness);
    // F3: the install itself writes the Gemini roles and the shared skills, so "clean" is judged after the uninstall.
    for (const nativeDir of [".codex", ".gemini", ".agents"]) assert.ok(!fs.existsSync(path.join(ws, nativeDir)) || walk(path.join(ws, nativeDir)).length === 0, `${harness}: ${nativeDir} left clean`);
    assert.deepEqual(bytes(), mine, `${harness}: uninstall returns the user's bytes`);
  }
});

test("046 F2: a malformed AGENTS.md or GEMINI.md stops install and uninstall with a one-line message in the chosen language and writes nothing", () => {
  for (const [harness, file] of [["codex", "AGENTS.md"], ["gemini", "GEMINI.md"]]) {
    for (const [lang, word] of [["en", "refuses"], ["pt", "recusa"], ["es", "rechaza"]]) {
      wipeHome(); const ws = fresh({ seed: false });
      fs.writeFileSync(path.join(ws, file), `mine\n${MD_BEGIN}\nhalf, no end\n`);
      const before = snapshot(ws);
      for (const extra of [[], ["--uninstall"]]) {
        assert.throws(() => run(argsFor(ws, harness, ["--lang", lang, ...extra]), q().log), (e) => {
          assert.equal(e.name, "Error"); assert.equal(e.code, 1);
          assert.ok(e.message.includes(file) && e.message.includes(word), e.message); assert.ok(!e.message.includes("\n"));
          return true;
        });
      }
      assert.deepEqual(snapshot(ws), before, `${harness} ${lang}`);
    }
  }
});

// ---- the table ----------------------------------------------------------------------------------------------------

test("compat row 9: every shipped harness declares usage none and no reader until verified live", () => {
  assert.deepEqual(USAGE_VALUES, ["reported", "counted", "none"]);
  for (const [h, a] of Object.entries(ADAPTERS)) {
    assert.equal(a.usage, "none", h);
    assert.equal(a.reader, null, h);
  }
});

test("020 §3.2.1: usage other than none needs a verified reader of the right shape", () => {
  const base = { ...ADAPTERS.codex };
  const fixDir = path.join(ROOT, "tests", "fixtures");
  const validReported = { command: ["x", "status"], parse: "mapPlanLimits", verifiedAt: "2026-11-24", cliVersionSeen: "1.0.0", networkByCli: false, fixtures: "tests/fixtures" };
  const validCounted = { files: ["~/.codex/sessions"], parse: "mapPlanLimits", verifiedAt: "2026-11-24", cliVersionSeen: "1.0.0", fixtures: "tests/fixtures" };
  assert.ok(fs.existsSync(fixDir));
  assert.deepEqual(validateAdapter("codex", base), []);
  assert.ok(validateAdapter("x", { ...base, usage: "maybe" }).length);
  assert.ok(validateAdapter("x", { ...base, usage: "reported", reader: null }).length);
  assert.ok(validateAdapter("x", { ...base, usage: "reported", reader: { command: ["x", "status"] } }).length, "no verifiedAt");
  assert.ok(validateAdapter("x", { ...base, usage: "counted", reader: { ...validReported } }).length, "counted needs files");
  assert.ok(validateAdapter("x", { ...base, usage: "reported", reader: { ...validReported, networkByCli: "no" } }).length, "networkByCli must be boolean");
  assert.ok(validateAdapter("x", { ...base, usage: "reported", reader: { ...validReported, fixtures: "tests/does-not-exist" } }).length, "missing fixtures dir");
  assert.ok(validateAdapter("x", { ...base, usage: "reported", reader: { ...validReported, command: ["x", "--token", "abc"] } }).length, "credential pattern");
  assert.deepEqual(validateAdapter("x", { ...base, usage: "reported", reader: validReported }), []);
  assert.deepEqual(validateAdapter("x", { ...base, usage: "counted", reader: validCounted }), []);
  assert.ok(validateAdapter("x", { ...base, usage: "reported", reader: { ...validReported, verifiedAt: "2026-99-99" } }).length, "impossible date");
  assert.ok(validateAdapter("x", { ...base, usage: "none", reader: validReported }).length, "none carries no reader");
});

test("020 §3.1/§4 + 031: Tier 1 plus the three Tier 2 adapters are in the table; antigravity and opencode wait for their own slice", () => {
  assert.deepEqual(NAMES.slice().sort(), ["claude", "codex", "copilot", "cursor", "gemini", "kimi"]);
  for (const [h, a] of Object.entries(ADAPTERS)) {
    assert.deepEqual(validateAdapter(h, a), [], h);
    assert.ok(["plugin", "markdown"].includes(a.install.kind), h);
    assert.equal(typeof a.sessionStart, "boolean", h);
  }
  const { l, log } = q();
  run(argsFor(fresh(), "antigravity,opencode", ["--dry-run"]), log);
  assert.equal(l.filter((s) => s.startsWith("unknown harness")).length, 2);
});

// ---- the shared contract (020 §3.3), one run per harness ------------------------------------------------------------

for (const h of NAMES) {
  test(`${h} 3.3.1: install twice gives identical files and exit code 0`, () => {
    wipeHome();
    const d = fresh();
    assert.equal(run(argsFor(d, h), q().log), 0);
    const a = snapshot(d);
    assert.equal(run(argsFor(d, h), q().log), 0);
    assert.deepEqual(snapshot(d), a);
  });

  test(`${h} 3.3.2: uninstall removes only AIPEx blocks, keeps user text, deletes only what became empty`, () => {
    wipeHome();
    const d = fresh();
    const before = fs.readFileSync(path.join(d, ".git", "hooks", "pre-commit"), "utf8");
    run(argsFor(d, h), q().log);
    run(argsFor(d, h, ["--uninstall"]), q().log);
    assert.equal(fs.readFileSync(path.join(d, ".git", "hooks", "pre-commit"), "utf8"), before);
    for (const f of ["AGENTS.md", "GEMINI.md"]) assert.ok(!fs.readFileSync(path.join(d, f), "utf8").includes(MD_BEGIN), f);
    assert.equal(fs.readFileSync(path.join(d, "AGENTS.md"), "utf8"), "# mine agents\n");
    assert.equal(fs.readFileSync(path.join(d, "GEMINI.md"), "utf8"), "# mine gemini\n");
    // no seed: what the install created alone is removed again, nothing else is left behind in the instruction files
    const e = fresh({ seed: false });
    run(argsFor(e, h), q().log);
    run(argsFor(e, h, ["--uninstall"]), q().log);
    for (const f of ["AGENTS.md", "GEMINI.md"]) assert.ok(!fs.existsSync(path.join(e, f)), f);
    assert.ok(!fs.existsSync(path.join(e, ".git", "hooks", "pre-commit")));
  });

  test(`${h} 3.3.3: no generated file carries an absolute path to this clone`, () => {
    wipeHome();
    const d = fresh();
    const { l, log } = q();
    run(argsFor(d, h), log);
    for (const rel of walk(d)) {
      if (rel.startsWith(".git" + path.sep) && rel !== path.join(".git", "hooks", "pre-commit")) continue;
      assert.ok(!fs.readFileSync(path.join(d, rel), "utf8").includes(ROOT), rel);
    }
    assert.ok(!l.join("\n").includes(ROOT));
    // the user tree: what install wrote under AIPEX_HOME (runtime copy, manifests, config). A scan that finds nothing proves nothing.
    const written = walk(process.env.AIPEX_HOME);
    assert.ok(written.length > 10, `install wrote ${written.length} files under AIPEX_HOME`);
    assert.ok(written.some((r) => r.endsWith("manifest.json")) && written.some((r) => r.includes(`scripts${path.sep}`)), "runtime copy and manifest were scanned");
    for (const rel of written) assert.ok(!fs.readFileSync(path.join(process.env.AIPEX_HOME, rel), "utf8").includes(ROOT), `home: ${rel}`);
  });

  test(`${h} 3.3.4: SessionStart emits valid JSON within 1,200 chars, or the instruction block carries the pointers in 40 lines`, () => {
    wipeHome();
    const d = fresh();
    if (ADAPTERS[h].sessionStart) {
      const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, "hooks", "hooks.json"), "utf8")).hooks;
      assert.ok(hooks.SessionStart && hooks.PreToolUse);
      const env = { ...process.env, AIPEX_SESSION_ID: "contract-1" };
      delete env.AIPEX_WORKSPACE; delete env.CLAUDE_PROJECT_DIR;
      const inside = spawnSync(process.execPath, [path.join(ROOT, "scripts", "role.mjs"), "context", "--stdin"], { cwd: d, env, input: "{}", encoding: "utf8" });
      assert.equal(inside.status, 0, inside.stderr);
      const ctx = JSON.parse(inside.stdout).hookSpecificOutput.additionalContext;
      assert.ok(ctx.length > 0 && ctx.length <= 1200, String(ctx.length));
      const none = fresh({ aipe: false, git: false, seed: false });
      const outside = spawnSync(process.execPath, [path.join(ROOT, "scripts", "role.mjs"), "context", "--stdin"], { cwd: none, env: { ...env, GIT_CEILING_DIRECTORIES: path.dirname(none) }, input: "{}", encoding: "utf8" });
      assert.deepEqual(JSON.parse(outside.stdout), {});
    } else {
      run(argsFor(d, h), q().log);
      const file = path.join(d, ADAPTERS[h].install.file);
      const text = fs.readFileSync(file, "utf8");
      const block = text.slice(text.indexOf(MD_BEGIN), text.indexOf("<!-- aipex:end -->") + 18);
      assert.ok(block.split("\n").length <= 40, String(block.split("\n").length));
      for (const pointer of ["role.mjs get --session", "resolve-specialist.mjs", "aipex route"]) assert.ok(block.includes(pointer), pointer);
    }
  });

  test(`${h} 3.3.5: without .aipe, without git, with hooks outside the repo or in a dry run the install degrades without throwing`, () => {
    wipeHome();
    for (const opts of [{ aipe: false, git: false, seed: false }, { aipe: true, git: false, seed: false }, { aipe: false, git: true, seed: false }]) {
      const d = fresh(opts);
      assert.doesNotThrow(() => assert.equal(run(argsFor(d, h), q().log), 0));
      assert.ok(!fs.existsSync(path.join(d, ".aipe")) || opts.aipe);
      if (!opts.aipe) assert.ok(!fs.existsSync(path.join(d, ".aipex")));
    }
    const d = fresh();
    spawnSync("git", ["config", "core.hooksPath", path.join(HOME, "elsewhere")], { cwd: d });
    const { l, log } = q();
    assert.equal(run(argsFor(d, h), log), 0);
    assert.ok(!fs.existsSync(path.join(HOME, "elsewhere")));
    assert.ok(l.some((s) => s.includes("core.hooksPath points outside")));
    const e = fresh();
    assert.equal(run(argsFor(e, h, ["--dry-run"]), q().log), 0);
    assert.ok(!fs.existsSync(path.join(e, ".aipex")));
  });

  test(`${h} 3.3.5 degradation: no hooks, no skills or subagents, no model field give valid fallback output and never throw`, () => {
    wipeHome();
    // no hooks: no hooks folder at all and an outside core.hooksPath; the instruction block (when the harness has no SessionStart) still carries the pointers
    const d = fresh({ seed: false });
    fs.rmSync(path.join(d, ".git", "hooks"), { recursive: true, force: true });
    spawnSync("git", ["config", "core.hooksPath", path.join(HOME, "elsewhere")], { cwd: d });
    assert.equal(run(argsFor(d, h), q().log), 0);
    if (!ADAPTERS[h].sessionStart) {
      const text = fs.readFileSync(path.join(d, ADAPTERS[h].install.file), "utf8");
      const block = text.slice(text.indexOf(MD_BEGIN), text.indexOf("<!-- aipex:end -->") + 18);
      assert.ok(block.length > 0 && block.split("\n").length <= 40);
      assert.ok(block.includes("aipex route"), "model guard fallback line");
    }
    // no persona registry: the resolver answers with an error code and a message, not a stack (F3: the AIPEx skills and roles the install writes are not personas;
    // Codex agent files stay off while their fields are unverified)
    assert.ok(!fs.existsSync(path.join(d, ".claude")), ".claude absent");
    assert.ok(!fs.existsSync(path.join(d, ".codex", "agents")), ".codex/agents absent"); // F4 part 2: `.codex/hooks.json` is written; agent files stay off while their fields are unverified
    if (h === "claude") for (const dir of [".agents", ".gemini"]) assert.ok(!fs.existsSync(path.join(d, dir)), `${dir} absent`);
    let r;
    assert.doesNotThrow(() => { r = resolveRun(["--repo", "nowhere", "--role", "dev"], { cwd: d, env: { ...process.env, AIPEX_WORKSPACE: d } }); });
    assert.ok([3, 4].includes(r.code), String(r.code));
    assert.match(r.stderr, /\S/);
    assert.ok(!/\n\s+at /.test(r.stderr), "no stack trace");
    // no model field: every rung of this harness has model null, so a route exits 13 CATALOG_GAP, writes no decision and invents no model
    const shipped = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts", "data", "catalog.json"), "utf8"));
    const mine = shipped.rungs.filter((r) => r.harness === h);
    assert.ok(mine.length > 0, "the shipped catalog has rungs for this harness");
    const s = setup({
      "user:accounts": { accounts: [{ harness: h, identifier: `${h}-id`, label: `${h} plan`, billing: "subscription", answeredBy: "human" }] },
      "user:catalog": { ...shipped, rungs: shipped.rungs.map((r) => (r.harness === h ? { ...r, model: null } : r)) },
      "user:policy": { leadership: { harness: h } },
      "ws:layout": { layout: 1 },
    });
    const out = [];
    let code;
    assert.doesNotThrow(() => { code = routeCli(["--kind", "docs", "--json"], { log: (x) => out.push(x), err: () => {}, env: { ...s.env, AIPEX_NOW: "2026-11-24T14:05:00Z", AIPEX_WORKSPACE: s.ws, AIPEX_LANG: "en" } }); });
    assert.equal(code, 13);
    const env = JSON.parse(out.join("\n"));
    assert.deepEqual([env.ok, env.data.id], [false, "CATALOG_GAP"]);
    assert.ok(env.data.skipped.some((x) => x.code === "MODEL_NULL"), "the null model is why");
    assert.ok(!JSON.stringify(env).includes('"model": "'), "no model invented");
    const led = path.join(s.ws, ".aipex", "router", "ledger.jsonl");
    assert.ok(!fs.existsSync(led) || !fs.readFileSync(led, "utf8").includes('"t":"decision"'), "no decision line");
  });
}

// ---- golden: install output per harness, taken on the code before the table dispatch ---------------------------------------

test("slice 9 golden: files written per harness (and the log) match the output taken before the refactor", { skip: skipWin(WHY_GOLDEN) }, () => {
  const got = {};
  for (const h of ["claude", "codex", "gemini", "claude,codex,gemini"]) {
    wipeHome();
    const d = fresh();
    const { l, log } = q();
    const code = run(argsFor(d, h, ["--lang", "en"]), log);
    got[h] = { code, files: snapshot(d), log: l.map((s) => norm(s, d)) };
  }
  // the runtime copy: its manifest content is volatile (hashes), but the ordered list of files it ships is pinned, so a runtime missing method/ or a script fails here
  const rt = path.join(process.env.AIPEX_HOME, "runtime");
  const ver = fs.readdirSync(rt)[0];
  got.runtimeFiles = JSON.parse(fs.readFileSync(path.join(rt, ver, "manifest.json"), "utf8")).files.map((f) => f.path).sort();
  if (process.env.AIPEX_UPDATE_GOLDEN === "1") {
    fs.mkdirSync(path.dirname(GOLDEN), { recursive: true });
    fs.writeFileSync(GOLDEN, JSON.stringify(got, null, 2) + "\n");
  }
  assert.deepEqual(got, JSON.parse(fs.readFileSync(GOLDEN, "utf8")));
});

test("slice 9 golden is independent of the checkout: a release tag on HEAD changes gitOrigin, not the golden's git", { skip: skipWin(WHY_SH) }, () => {
  // A throwaway repository whose HEAD carries an aipex-v* tag: the real git reports `tag`, the golden's git (the shim) reports a plain checkout.
  const repo = real(fs.mkdtempSync(path.join(os.tmpdir(), "aipex-hc-tagged-")));
  const g = (...a) => spawnSync(gitBin, ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { encoding: "utf8" });
  g("init", "-q"); g("commit", "-q", "--allow-empty", "-m", "x"); g("tag", "aipex-v9.9.9");
  const probe = `import("${new URL("../scripts/lib/install-version.mjs", import.meta.url).href}").then((m) => console.log(JSON.stringify(m.gitOrigin(${JSON.stringify(repo)}))))`;
  const origin = (env) => JSON.parse(spawnSync(process.execPath, ["-e", probe], { env, encoding: "utf8" }).stdout);
  assert.equal(origin({ PATH: path.dirname(gitBin) }).source, "tag");
  assert.equal(origin({ PATH: BIN }).source, "checkout");
  assert.equal(origin({ PATH: BIN }).commit, origin({ PATH: path.dirname(gitBin) }).commit, "everything but the tag question still reaches the real git");
});
