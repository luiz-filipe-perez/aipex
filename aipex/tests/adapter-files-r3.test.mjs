// Spec 046 F2 round 3: lock + intent-first writes, crash recovery, stable item identity, and the path/IO hardening.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AdapterFileError, installJsonItem, installOwnedFile, removeJsonItem, removeOwnedFile } from "../scripts/lib/adapter-files.mjs";
import { acquireLock } from "../scripts/lib/safe-fs.mjs";
import { stateDir } from "../scripts/lib/paths.mjs";
import { skipWin } from './_platform.mjs';
const WHY_MODE = 'Windows ignores POSIX permission bits, so the failure cannot be provoked there';

const LIB = fileURLToPath(new URL("../scripts/lib/adapter-files.mjs", import.meta.url));
const made = [];
const ws = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "aipex-r3-"))); made.push(d); return d; };
after(() => { for (const d of made) { try { fs.chmodSync(path.join(d, ".codex"), 0o755); } catch {} fs.rmSync(d, { recursive: true, force: true }); } });
const read = (w, rel) => fs.readFileSync(path.join(w, rel));
const put = (w, rel, text) => { fs.mkdirSync(path.dirname(path.join(w, rel)), { recursive: true }); fs.writeFileSync(path.join(w, rel), text); };
const refuses = (fn, kind) => assert.throws(fn, (e) => e instanceof AdapterFileError && (!kind || e.kind === kind), kind);
function tree(w, rel = "") {
  const out = {}; const p = path.join(w, rel);
  for (const n of fs.readdirSync(p).sort()) {
    const r = path.join(rel, n); const st = fs.lstatSync(path.join(w, r));
    if (st.isDirectory()) { out[`${r}/`] = "dir"; Object.assign(out, tree(w, r)); }
    else out[r] = fs.readFileSync(path.join(w, r)).toString("latin1");
  }
  return out;
}
const MAN = (w) => path.relative(w, path.join(stateDir(w), "native-ownership.json"));
const REL = ".codex/hooks.json";
const at = ["hooks", "PreToolUse"];
const hook = (command, matcher = "Bash") => ({ id: "codex.PreToolUse.guard", at, item: { matcher, hooks: [{ type: "command", command }] } });
const items = (w) => JSON.parse(read(w, REL)).hooks.PreToolUse;
const manifest = (w) => JSON.parse(read(w, MAN(w)));
const crash = (name) => ({ onStep: (s) => { if (s === name) throw Object.assign(new Error("simulated crash"), { crash: true }); } });
const crashes = (fn) => assert.throws(fn, (e) => e.crash === true);

// ---- D-r2-1: concurrency -----------------------------------------------------------------------------------------------

test("R3 four processes installing at the same instant lose no item and leave no file outside the manifest (20 rounds)", async () => {
  const root = ws(); const child = path.join(root, "child.mjs");
  fs.writeFileSync(child, `const [LIB, w, kind, i, t] = process.argv.slice(2); const A = await import((await import("node:url")).pathToFileURL(LIB).href); while (Date.now() < +t) {}
try { if (kind === "item") A.installJsonItem(w, ".codex/hooks.json", { id: "i" + i, at: ["hooks","PreToolUse"], item: { matcher: "m" + i, hooks: [{ type: "command", command: "aipex-guard " + i }] } });
else A.installOwnedFile(w, ".codex/agents/aipex-" + i + ".toml", "n = " + i + "\\n"); } catch (e) { console.log("ERR " + (e.kind || e.code) + " " + e.message.slice(0, 120)); process.exitCode = 3; }`);
  for (let t = 0; t < 20; t++) {
    const w = path.join(root, `w${t}`); fs.mkdirSync(w); const go = Date.now() + 700; let out = "";
    const codes = await Promise.all([0, 1, 2, 3].map((i) => new Promise((res) => {
      const p = spawn(process.execPath, [child, LIB, w, i < 2 ? "item" : "file", String(i), String(go)]); p.stdout.on("data", (d) => { out += d; }); p.on("exit", res);
    })));
    assert.deepEqual(codes, [0, 0, 0, 0], `round ${t}: ${out}`);
    assert.deepEqual(items(w).map((x) => x.matcher).sort(), ["m0", "m1"], `round ${t}: no item lost`);
    const m = manifest(w);
    assert.deepEqual(Object.keys(m.entries).sort(), [".codex/agents/aipex-2.toml", ".codex/agents/aipex-3.toml", ".codex/hooks.json#i0", ".codex/hooks.json#i1"], `round ${t}`);
    assert.ok(Object.values(m.entries).every((e) => e.state === "done"));
    for (const [k, i] of [["i0", 0], ["i1", 1]]) removeJsonItem(w, REL, { id: k }); 
    removeOwnedFile(w, ".codex/agents/aipex-2.toml"); removeOwnedFile(w, ".codex/agents/aipex-3.toml");
    assert.deepEqual(fs.readdirSync(w), [], `round ${t}: uninstall leaves nothing`);
  }
});

test("R3 an install that finds the manifest lock held by another live process waits, then refuses (busy), writing nothing", () => {
  const w = ws(); fs.mkdirSync(path.join(w, ".aipex"));
  const release = acquireLock(path.join(stateDir(w), "native-ownership.lock"), [w]); assert.ok(release);
  try {
    refuses(() => installOwnedFile(w, ".codex/agents/aipex-a.toml", "x\n"), "busy");
    refuses(() => installJsonItem(w, REL, hook("aipex g")), "busy");
    assert.ok(!fs.existsSync(path.join(w, ".codex")) && !fs.existsSync(path.join(w, MAN(w))));
  } finally { release(); }
  assert.equal(installOwnedFile(w, ".codex/agents/aipex-a.toml", "x\n").changed, true);
});

// ---- D-r2-1: a crash between any two steps ends consistent ------------------------------------------------------------

const PHASES = ["intent", "written", "done"];
for (const phase of PHASES) {
  test(`R3 crash after "${phase}": file install, replace and uninstall end consistent`, () => {
    const rel = ".codex/agents/aipex-a.toml";
    // fresh install
    let w = ws(); put(w, "keep.txt", "k\n"); const clean = tree(w);
    crashes(() => installOwnedFile(w, rel, "v1\n", crash(phase)));
    assert.equal(installOwnedFile(w, rel, "v1\n").changed, phase === "intent");
    assert.equal(read(w, rel).toString(), "v1\n"); assert.equal(removeOwnedFile(w, rel).changed, true); assert.deepEqual(tree(w), clean);
    // crash then uninstall straight away
    w = ws(); put(w, "keep.txt", "k\n");
    crashes(() => installOwnedFile(w, rel, "v1\n", crash(phase))); removeOwnedFile(w, rel); assert.deepEqual(tree(w), { "keep.txt": "k\n" });
    // replace v1 by v2
    w = ws(); installOwnedFile(w, rel, "v1\n");
    crashes(() => installOwnedFile(w, rel, "v2\n", crash(phase)));
    installOwnedFile(w, rel, "v2\n"); assert.equal(read(w, rel).toString(), "v2\n"); removeOwnedFile(w, rel); assert.deepEqual(fs.readdirSync(w), []);
    // uninstall
    w = ws(); installOwnedFile(w, rel, "v1\n");
    crashes(() => removeOwnedFile(w, rel, crash(phase)));
    installOwnedFile(w, rel, "v1\n"); assert.equal(read(w, rel).toString(), "v1\n"); removeOwnedFile(w, rel); assert.deepEqual(fs.readdirSync(w), []);
    w = ws(); installOwnedFile(w, rel, "v1\n");
    crashes(() => removeOwnedFile(w, rel, crash(phase))); removeOwnedFile(w, rel); assert.deepEqual(fs.readdirSync(w), []);
  });

  test(`R3 crash after "${phase}": hook item install, replace and uninstall end consistent`, () => {
    const user = '{\n    "theme": "dark"\n}\n';
    let w = ws(); put(w, REL, user);
    crashes(() => installJsonItem(w, REL, hook("aipex v1"), crash(phase)));
    installJsonItem(w, REL, hook("aipex v1")); assert.equal(items(w).length, 1);
    removeJsonItem(w, REL, hook("aipex v1")); assert.equal(read(w, REL).toString(), user); assert.ok(!fs.existsSync(path.join(w, ".aipex")));
    w = ws(); put(w, REL, user);
    crashes(() => installJsonItem(w, REL, hook("aipex v1"), crash(phase))); removeJsonItem(w, REL, hook("aipex v1")); assert.equal(read(w, REL).toString(), user);
    // file created by the AIPEx
    w = ws(); crashes(() => installJsonItem(w, REL, hook("aipex v1"), crash(phase))); removeJsonItem(w, REL, hook("aipex v1")); assert.deepEqual(fs.readdirSync(w), []);
    // v1 -> v2
    w = ws(); put(w, REL, user); installJsonItem(w, REL, hook("aipex v1"));
    crashes(() => installJsonItem(w, REL, hook("aipex v2"), crash(phase)));
    installJsonItem(w, REL, hook("aipex v2")); assert.deepEqual(items(w).map((x) => x.hooks[0].command), ["aipex v2"]);
    removeJsonItem(w, REL, hook("x")); assert.equal(read(w, REL).toString(), user);
    // uninstall
    w = ws(); put(w, REL, user); installJsonItem(w, REL, hook("aipex v1"));
    crashes(() => removeJsonItem(w, REL, hook("aipex v1"), crash(phase)));
    installJsonItem(w, REL, hook("aipex v1")); assert.equal(items(w).length, 1); removeJsonItem(w, REL, hook("aipex v1")); assert.equal(read(w, REL).toString(), user);
    w = ws(); installJsonItem(w, REL, hook("aipex v1"));
    crashes(() => removeJsonItem(w, REL, hook("aipex v1"), crash(phase))); removeJsonItem(w, REL, hook("aipex v1")); assert.deepEqual(fs.readdirSync(w), []);
  });
}

test("R3 a process that really dies mid-install leaves a lock a later run recovers from", () => {
  const w = ws(); const child = path.join(ws(), "die.mjs");
  fs.writeFileSync(child, `import { installJsonItem } from ${JSON.stringify(pathToFileURL(LIB).href)};
installJsonItem(${JSON.stringify(w)}, ".codex/hooks.json", { id: "g", at: ["hooks","PreToolUse"], item: { command: "aipex g" } }, { onStep: (s) => { if (s === "written") process.exit(9); } });`);
  assert.equal(spawnSync(process.execPath, [child]).status, 9);
  assert.ok(fs.existsSync(path.join(stateDir(w), "native-ownership.lock")), "the dead process left its lock");
  assert.equal(manifest(w).entries[".codex/hooks.json#g"].state, "pending");
  assert.equal(installJsonItem(w, REL, { id: "g", at, item: { command: "aipex g" } }).changed, false, "reconciled to done, item already there");
  removeJsonItem(w, REL, { id: "g" }); assert.deepEqual(fs.readdirSync(w), []);
});

test("R3 a pending entry whose file holds other content is the user's: it is forgotten, never deleted", () => {
  const w = ws(); const rel = ".codex/agents/aipex-a.toml";
  crashes(() => installOwnedFile(w, rel, "ours\n", crash("intent")));
  put(w, rel, "the user wrote this meanwhile\n");
  assert.equal(removeOwnedFile(w, rel).changed, false);
  assert.equal(read(w, rel).toString(), "the user wrote this meanwhile\n");
  assert.ok(!fs.existsSync(path.join(w, MAN(w))));
});

// ---- D-r2-2: stable identity ------------------------------------------------------------------------------------------

test("R3 installing v2 under the same id replaces v1 (one item); uninstall returns the original bytes", () => {
  const w = ws(); const user = '{\n  "hooks": {\n    "PreToolUse": [\n      {\n        "matcher": "Edit"\n      }\n    ]\n  }\n}\n'; put(w, REL, user);
  installJsonItem(w, REL, hook("aipex guard v1")); installJsonItem(w, REL, hook("aipex guard v2", "Write"));
  assert.deepEqual(items(w).map((x) => x.matcher), ["Edit", "Write"]); assert.equal(items(w).filter((x) => x.hooks).length, 1);
  assert.equal(items(w)[1].hooks[0].command, "aipex guard v2");
  assert.equal(Object.keys(manifest(w).entries).length, 1);
  assert.equal(installJsonItem(w, REL, hook("aipex guard v2", "Write")).changed, false);
  removeJsonItem(w, REL, { id: hook().id }); assert.equal(read(w, REL).toString(), user);
});

test("R3 v2 is refused when the user edited v1, and nothing changes", () => {
  const w = ws(); installJsonItem(w, REL, hook("aipex guard v1"));
  const j = JSON.parse(read(w, REL)); j.hooks.PreToolUse[0].matcher = "Mine"; put(w, REL, `${JSON.stringify(j, null, 2)}\n`); const before = tree(w);
  refuses(() => installJsonItem(w, REL, hook("aipex guard v2")), "edited"); refuses(() => removeJsonItem(w, REL, { id: hook().id }), "edited");
  assert.deepEqual(tree(w), before);
});

test("R3 two AIPEx items with the same command are told apart by id: the user deleting one leaves the other removable (P1)", () => {
  const w = ws(); const a = { id: "a", at, item: { matcher: "A", hooks: [{ type: "command", command: "aipex-guard" }] } }; const b = { id: "b", at, item: { matcher: "B", hooks: [{ type: "command", command: "aipex-guard" }] } };
  installJsonItem(w, REL, a); installJsonItem(w, REL, b);
  const j = JSON.parse(read(w, REL)); j.hooks.PreToolUse = j.hooks.PreToolUse.filter((x) => x.matcher !== "A"); put(w, REL, `${JSON.stringify(j, null, 2)}\n`);
  assert.equal(removeJsonItem(w, REL, { id: "a" }).changed, false);
  assert.equal(removeJsonItem(w, REL, { id: "b" }).changed, true);
  assert.deepEqual(fs.readdirSync(w), []);
});

test("R3 an item the user deleted: reinstall says it is gone (removed), uninstall forgets it and tidies the empty array AIPEx made (P3)", () => {
  const w = ws(); put(w, REL, '{\n  "theme": "dark"\n}\n'); installJsonItem(w, REL, hook("aipex g"));
  const j = JSON.parse(read(w, REL)); j.hooks.PreToolUse = []; put(w, REL, `${JSON.stringify(j, null, 2)}\n`);
  assert.throws(() => installJsonItem(w, REL, hook("aipex g")), (e) => e.kind === "removed" && /removed|removida|eliminó/.test(e.messages.en + e.messages.pt + e.messages.es));
  assert.equal(removeJsonItem(w, REL, { id: hook().id }).changed, true);
  assert.equal(read(w, REL).toString(), '{\n  "theme": "dark"\n}\n');
  assert.ok(!fs.existsSync(path.join(w, ".aipex")));
});

test("R3 removing the last item of an event AIPEx created drops the empty array and event object, and only those", () => {
  const w = ws(); put(w, REL, '{\n  "hooks": {\n    "Stop": []\n  }\n}\n'); installJsonItem(w, REL, hook("aipex g"));
  removeJsonItem(w, REL, { id: hook().id });
  assert.equal(read(w, REL).toString(), '{\n  "hooks": {\n    "Stop": []\n  }\n}\n');
});

// ---- P2, P4, P6 ---------------------------------------------------------------------------------------------------------

test("R3 refuses a .git component at any depth", () => {
  const w = ws();
  for (const rel of ["a/.git/hooks/aipex-x", "sub/.git/config", ".git/hooks/aipex-x", "x/.GIT/aipex-y"]) {
    refuses(() => installOwnedFile(w, rel, "x\n"), "unsafe"); refuses(() => installJsonItem(w, rel, hook("aipex g")), "unsafe");
  }
  assert.deepEqual(fs.readdirSync(w), []);
});

test("R3 safe-fs failures become AdapterFileError naming the file in en/pt/es", { skip: (process.getuid?.() === 0 && "root ignores permissions") || skipWin(WHY_MODE) }, () => {
  const w = ws(); fs.mkdirSync(path.join(w, ".codex")); fs.chmodSync(path.join(w, ".codex"), 0o500);
  for (const fn of [() => installOwnedFile(w, ".codex/agents/aipex-a.toml", "x\n"), () => installJsonItem(w, REL, hook("aipex g"))]) {
    assert.throws(fn, (e) => e instanceof AdapterFileError && e.kind === "io" && ["en", "pt", "es"].every((l) => /\.codex\//.test(e.messages[l]) && /EACCES/.test(e.messages[l])));
  }
  fs.chmodSync(path.join(w, ".codex"), 0o755);
  assert.deepEqual(fs.readdirSync(path.join(w, ".codex")), [], "nothing written");
  assert.ok(!fs.existsSync(path.join(w, ".aipex")), "no lock folder left behind");
});

test("R3 a manifest that points outside the workspace is malformed: nothing outside is touched", () => {
  const base = ws(); const w = path.join(base, "w"); fs.mkdirSync(w); fs.mkdirSync(path.join(base, "victim"));
  installOwnedFile(w, ".codex/agents/aipex-a.toml", "x\n");
  const m = manifest(w); m.entries[".codex/agents/aipex-a.toml"].createdDirs = ["../victim"]; fs.writeFileSync(path.join(w, MAN(w)), JSON.stringify(m));
  refuses(() => removeOwnedFile(w, ".codex/agents/aipex-a.toml"), "malformed");
  assert.ok(fs.existsSync(path.join(base, "victim")) && fs.existsSync(path.join(w, ".codex/agents/aipex-a.toml")));
});

test("R3 refuses a file with more than one hardlink before writing or removing (P6)", () => {
  const base = ws(); const w = path.join(base, "w"); const elsewhere = path.join(base, "other.json"); fs.mkdirSync(w);
  put(w, REL, "{}\n"); fs.linkSync(path.join(w, REL), elsewhere);
  refuses(() => installJsonItem(w, REL, hook("aipex g")), "unsafe");
  assert.equal(fs.readFileSync(elsewhere, "utf8"), "{}\n"); assert.equal(read(w, REL).toString(), "{}\n");
  const owned = ".codex/agents/aipex-a.toml"; installOwnedFile(w, owned, "x\n"); fs.linkSync(path.join(w, owned), path.join(base, "o2"));
  refuses(() => removeOwnedFile(w, owned), "unsafe"); refuses(() => installOwnedFile(w, owned, "y\n"), "unsafe");
  assert.equal(read(w, owned).toString(), "x\n"); assert.equal(fs.readFileSync(path.join(base, "o2"), "utf8"), "x\n");
});

test("R4 the user edits the COMMAND of the AIPEx hook: install v2, uninstall and reinstall all refuse (edited) and write nothing", () => {
  const w = ws(); const H = (c) => ({ id: "codex.PreToolUse.guard", at, item: { matcher: "Bash", hooks: [{ type: "command", command: c }] } });
  installJsonItem(w, REL, H("node .aipex/hooks/aipex-guard.mjs"));
  const j = JSON.parse(read(w, REL)); j.hooks.PreToolUse[0].hooks[0].command = "node .aipex/hooks/aipex-guard.mjs --strict"; put(w, REL, `${JSON.stringify(j, null, 2)}\n`);
  const before = tree(w);
  refuses(() => installJsonItem(w, REL, H("node .aipex/hooks/aipex-guard.mjs --v2")), "edited");
  refuses(() => removeJsonItem(w, REL, { id: "codex.PreToolUse.guard" }), "edited");
  refuses(() => installJsonItem(w, REL, H("node .aipex/hooks/aipex-guard.mjs --v2")), "edited");
  assert.deepEqual(tree(w), before);
  try { removeJsonItem(w, REL, { id: "codex.PreToolUse.guard" }); } catch (e) { for (const l of ["en", "pt", "es"]) assert.ok(e.messages[l].includes(REL)); }
});

test("R4 an item AIPEx did not write and that shares no AIPEx word is not taken for the edited hook: gone by hand stays `removed`", () => {
  const w = ws(); installJsonItem(w, REL, hook("aipex guard v1"));
  const j = JSON.parse(read(w, REL)); j.hooks.PreToolUse = [{ matcher: "Mine", hooks: [{ type: "command", command: "other-tool" }] }]; put(w, REL, `${JSON.stringify(j, null, 2)}\n`);
  refuses(() => installJsonItem(w, REL, hook("aipex guard v2")), "removed");
});

test("R4 a folder where the lock file belongs is an `io` refusal naming the path (en/pt/es), at once, not `busy`", () => {
  const w = ws(); fs.mkdirSync(path.join(stateDir(w), "native-ownership.lock"), { recursive: true });
  const t = Date.now();
  for (const fn of [() => installOwnedFile(w, ".codex/agents/aipex-a.toml", "x\n"), () => removeOwnedFile(w, ".codex/agents/aipex-a.toml"), () => installJsonItem(w, REL, hook("aipex g"))]) {
    assert.throws(fn, (e) => e instanceof AdapterFileError && e.kind === "io" && ["en", "pt", "es"].every((l) => e.messages[l].includes("native-ownership.lock")));
  }
  assert.ok(Date.now() - t < 1500);
});
