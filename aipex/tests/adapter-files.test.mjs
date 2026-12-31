// Spec 046 F2: native adapter ownership. Whole aipex-* files and single JSON array items; byte-exact install, reinstall and uninstall.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  AdapterFileError, installJsonItem, installOwnedFile, removeJsonItem, removeOwnedFile, removeOwnedMarkdown, upsertOwnedMarkdown,
} from "../scripts/lib/adapter-files.mjs";
import { stateDir } from "../scripts/lib/paths.mjs";
import { skipWin } from './_platform.mjs';
const WHY_MODE = 'Windows ignores POSIX permission bits, so the failure cannot be provoked there';

const made = [];
const ws = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "aipex-af-"))); made.push(d); return d; };
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const read = (w, rel) => fs.readFileSync(path.join(w, rel));
const has = (w, rel) => fs.existsSync(path.join(w, rel));
const put = (w, rel, text) => { fs.mkdirSync(path.dirname(path.join(w, rel)), { recursive: true }); fs.writeFileSync(path.join(w, rel), text); };
const refuses = (fn, kind) => assert.throws(fn, (e) => e instanceof AdapterFileError && (!kind || e.kind === kind));
/** Every file, folder and symlink under `w` with its bytes and mode: the whole observable state. */
function tree(w, rel = "") {
  const out = {}; const p = path.join(w, rel);
  for (const n of fs.readdirSync(p).sort()) {
    const r = path.join(rel, n); const st = fs.lstatSync(path.join(w, r));
    if (st.isSymbolicLink()) out[r] = `link:${fs.readlinkSync(path.join(w, r))}`;
    else if (st.isDirectory()) { out[`${r}/`] = "dir"; Object.assign(out, tree(w, r)); }
    else out[r] = `${fs.readFileSync(path.join(w, r)).toString("latin1")}|${(st.mode & 0o777).toString(8)}`;
  }
  return out;
}

const REL = ".codex/hooks.json";
const HOOK = { id: "claude.PreToolUse.guard", at: ["hooks", "PreToolUse"], item: { matcher: "Bash", hooks: [{ type: "command", command: "node aipex-guard.mjs" }] } };
const MANIFEST = (w) => path.relative(w, path.join(stateDir(w), "native-ownership.json"));

// ---- JSON: the bytes the user wrote come back exactly ----------------------------------------------------------------

const KEPT = [
  ["2 spaces, LF", '{\n  "theme": "dark",\n  "hooks": {\n    "Stop": []\n  }\n}\n'],
  ["4 spaces", '{\n    "b": 1,\n    "a": [\n        1,\n        2\n    ]\n}\n'],
  ["tabs", '{\n\t"a": {\n\t\t"b": true\n\t}\n}\n'],
  ["CRLF", '{\r\n  "a": 1\r\n}\r\n'],
  ["no final newline", '{\n  "a": 1\n}'],
  ["other event already there", '{\n  "hooks": {\n    "PreToolUse": [\n      {\n        "matcher": "Edit"\n      }\n    ]\n  }\n}\n'],
  ["empty hooks object", '{\n  "hooks": {}\n}\n'],
  ["empty document", "{}\n"],
];
for (const [label, orig] of KEPT) {
  test(`F2 JSON item (${label}): install, install again and uninstall are byte-exact`, () => {
    const w = ws(); put(w, REL, orig);
    assert.equal(installJsonItem(w, REL, HOOK).changed, true);
    const once = tree(w); const installed = read(w, REL);
    assert.notDeepEqual(installed, Buffer.from(orig));
    const parsed = JSON.parse(installed.toString());
    assert.deepEqual(parsed.hooks.PreToolUse.at(-1), HOOK.item);
    if (orig.includes("\r\n")) assert.ok(!/[^\r]\n/.test(installed.toString()), "CRLF kept");
    if (!orig.endsWith("\n")) assert.ok(!installed.toString().endsWith("\n"), "no final newline kept");
    assert.equal(installJsonItem(w, REL, HOOK).changed, false);
    assert.deepEqual(tree(w), once);
    assert.equal(removeJsonItem(w, REL, HOOK).changed, true);
    assert.deepEqual(read(w, REL), Buffer.from(orig));
    assert.ok(!has(w, MANIFEST(w)) && !has(w, ".aipex"), "no state left");
    assert.equal(removeJsonItem(w, REL, HOOK).changed, false);
  });
}

test("F2 JSON item: the installed bytes are exactly the user's layout plus the one item", () => {
  const w = ws(); put(w, REL, '{\n    "a": 1\n}\n');
  installJsonItem(w, REL, { id: "stop", at: ["hooks", "Stop"], item: { command: "aipex stop" } });
  assert.equal(read(w, REL).toString(), '{\n    "a": 1,\n    "hooks": {\n        "Stop": [\n            {\n                "command": "aipex stop"\n            }\n        ]\n    }\n}\n');
});

for (const [label, orig] of [
  ["a number beyond the safe range", '{\n  "id": 12345678901234567890\n}\n'],
  ["a unicode escape", '{\n  "a": "\\u00e9"\n}\n'],
  ["1.0", '{\n  "w": 1.0\n}\n'],
  ["a one-line array", '{\n  "a": [1, 2]\n}\n'],
  ["a compact document", '{"a":1}'],
  ["mixed line endings", '{\r\n  "a": 1,\n  "b": 2\r\n}\r\n'],
  ["duplicate keys", '{\n  "a": 1,\n  "a": 2\n}\n'],
  ["a byte order mark", '\ufeff{\n  "a": 1\n}\n'],
]) {
  test(`F2 JSON item: refuses (en/pt/es, file named, nothing written) when the file has ${label}`, () => {
    const w = ws(); put(w, REL, orig); const before = tree(w);
    try { installJsonItem(w, REL, HOOK); assert.fail("accepted"); } catch (e) {
      if (!(e instanceof AdapterFileError)) throw e;
      for (const lang of ["en", "pt", "es"]) assert.ok(e.messages[lang].includes(REL), lang);
    }
    assert.deepEqual(tree(w), before);
  });
}

test("F2 JSON item: a file AIPEx creates is deleted with its folder and state; a folder the user had stays", () => {
  const w = ws(); installJsonItem(w, REL, HOOK);
  assert.ok(has(w, REL) && has(w, MANIFEST(w)));
  assert.deepEqual(JSON.parse(read(w, REL)), { hooks: { PreToolUse: [HOOK.item] } });
  removeJsonItem(w, REL, HOOK);
  assert.deepEqual(fs.readdirSync(w), []);
  const x = ws(); fs.mkdirSync(path.join(x, ".codex"));
  installJsonItem(x, REL, HOOK); removeJsonItem(x, REL, HOOK);
  assert.deepEqual(fs.readdirSync(x), [".codex"]); assert.deepEqual(fs.readdirSync(path.join(x, ".codex")), []);
});

test("F2 JSON item: a user's own hooks.aipex key, other items and other events are never removed", () => {
  const w = ws(); const orig = '{\n  "hooks": {\n    "aipex": {\n      "mine": true\n    },\n    "PreToolUse": [\n      {\n        "matcher": "Edit"\n      }\n    ]\n  }\n}\n';
  put(w, REL, orig);
  assert.equal(removeJsonItem(w, REL, HOOK).changed, false);
  assert.equal(read(w, REL).toString(), orig, "never installed: nothing removed");
  installJsonItem(w, REL, HOOK); removeJsonItem(w, REL, HOOK);
  assert.equal(read(w, REL).toString(), orig);
});

test("F2 JSON item: the same event twice and two AIPEx items share the array and leave nothing behind", () => {
  const w = ws(); const second = { id: "claude.PreToolUse.edit", at: HOOK.at, item: { matcher: "Edit", hooks: [{ type: "command", command: "aipex edit" }] } };
  installJsonItem(w, REL, HOOK); installJsonItem(w, REL, second);
  assert.equal(JSON.parse(read(w, REL)).hooks.PreToolUse.length, 2);
  removeJsonItem(w, REL, HOOK);
  assert.deepEqual(JSON.parse(read(w, REL)).hooks.PreToolUse, [second.item]);
  removeJsonItem(w, REL, second);
  assert.deepEqual(fs.readdirSync(w), []);
});

test("F2 JSON item: an item the user edited after install is kept and the removal is refused; one the user deleted is forgotten", () => {
  const w = ws(); installJsonItem(w, REL, HOOK);
  const j = JSON.parse(read(w, REL)); j.hooks.PreToolUse[0].matcher = "Mine"; put(w, REL, `${JSON.stringify(j, null, 2)}\n`);
  const edited = tree(w);
  refuses(() => removeJsonItem(w, REL, HOOK), "edited");
  refuses(() => installJsonItem(w, REL, HOOK), "edited");
  assert.deepEqual(tree(w), edited);
  delete j.hooks.PreToolUse[0].hooks; put(w, REL, `${JSON.stringify({ hooks: { Stop: [] } }, null, 2)}\n`);
  assert.equal(removeJsonItem(w, REL, HOOK).changed, false);
  assert.ok(!has(w, MANIFEST(w)), "manifest entry dropped");
  assert.deepEqual(JSON.parse(read(w, REL)), { hooks: { Stop: [] } });
});

test("F2 JSON item: an identical item the user wrote is user-owned: install refuses and uninstall leaves it", () => {
  const w = ws(); put(w, REL, `${JSON.stringify({ hooks: { PreToolUse: [HOOK.item] } }, null, 2)}\n`); const before = tree(w);
  refuses(() => installJsonItem(w, REL, HOOK), "conflict");
  assert.equal(removeJsonItem(w, REL, HOOK).changed, false);
  assert.deepEqual(tree(w), before);
});

test("F2 JSON item: wrong shapes refuse without touching the file", () => {
  const w = ws();
  for (const orig of ['{\n  "hooks": []\n}\n', '{\n  "hooks": {\n    "PreToolUse": {}\n  }\n}\n', "[]\n", "{ not json\n", "// c\n{}\n", ""]) {
    put(w, REL, orig); const before = tree(w);
    refuses(() => installJsonItem(w, REL, HOOK));
    assert.deepEqual(tree(w), before);
  }
  refuses(() => installJsonItem(w, REL, { id: "x", at: [], item: HOOK.item }), "unsafe");
  refuses(() => installJsonItem(w, REL, { id: "x", at: ["hooks", "x"], item: {} }), "unsafe"); // ownership is the stable id, not a word in the text: only an empty item is refused
});

test("F2 JSON item: file mode is kept (0644 stays 0644)", { skip: skipWin(WHY_MODE) }, () => {
  const w = ws(); put(w, REL, "{}\n"); fs.chmodSync(path.join(w, REL), 0o644);
  installJsonItem(w, REL, HOOK); removeJsonItem(w, REL, HOOK);
  assert.equal(fs.statSync(path.join(w, REL)).mode & 0o777, 0o644);
});

test("F2 dry run writes no byte and creates no folder", () => {
  const w = ws(); put(w, "keep.json", "{}\n"); const before = tree(w);
  assert.equal(installJsonItem(w, REL, HOOK, { dryRun: true }).changed, true);
  assert.equal(installOwnedFile(w, ".gemini/agents/aipex-a.md", "x\n", { dryRun: true }).changed, true);
  assert.deepEqual(tree(w), before);
  installJsonItem(w, REL, HOOK); installOwnedFile(w, ".gemini/agents/aipex-a.md", "x\n");
  const installed = tree(w);
  removeJsonItem(w, REL, HOOK, { dryRun: true }); removeOwnedFile(w, ".gemini/agents/aipex-a.md", { dryRun: true });
  assert.deepEqual(tree(w), installed);
});

// ---- whole files ---------------------------------------------------------------------------------------------------

test("F2 owned file: install, again, uninstall; folders AIPEx made are removed, folders the user had stay", () => {
  const w = ws(); const rel = ".agents/skills/aipex-demo/SKILL.md"; put(w, ".agents/mine/SKILL.md", "mine\n"); const before = tree(w);
  assert.equal(installOwnedFile(w, rel, "---\nname: aipex-demo\n---\nbody\n").changed, true);
  const once = tree(w);
  assert.equal(installOwnedFile(w, rel, "---\nname: aipex-demo\n---\nbody\n").changed, false);
  assert.deepEqual(tree(w), once);
  assert.equal(installOwnedFile(w, rel, "---\nname: aipex-demo\n---\nnew\n").changed, true, "AIPEx may update its own file");
  assert.equal(removeOwnedFile(w, rel).changed, true);
  assert.deepEqual(tree(w), before);
});

test("F2 owned file: never replaces or removes a file AIPEx did not write, or one the user edited", () => {
  const w = ws(); const rel = ".codex/agents/aipex-x.toml";
  put(w, rel, 'name = "mine"\n'); const mine = tree(w);
  refuses(() => installOwnedFile(w, rel, 'name = "ours"\n'), "conflict");
  assert.equal(removeOwnedFile(w, rel).changed, false);
  assert.deepEqual(tree(w), mine);
  const x = ws(); installOwnedFile(x, rel, 'name = "ours"\n'); put(x, rel, 'name = "ours"\nmodel = "mine"\n'); const edited = tree(x);
  refuses(() => removeOwnedFile(x, rel), "edited"); refuses(() => installOwnedFile(x, rel, 'name = "ours2"\n'), "edited");
  assert.deepEqual(tree(x), edited);
  refuses(() => installOwnedFile(ws(), ".codex/agents/plain.toml", "x\n"), "unsafe");
});

// ---- paths ---------------------------------------------------------------------------------------------------------

test("F2 refuses a symlinked folder or file, '..', an absolute path and a path outside the workspace, writing nothing", () => {
  const base = ws(); const w = path.join(base, "ws"); const out = path.join(base, "outside"); fs.mkdirSync(w); fs.mkdirSync(out);
  fs.symlinkSync(out, path.join(w, ".codex"));
  refuses(() => installJsonItem(w, REL, HOOK), "unsafe");
  refuses(() => installOwnedFile(w, ".codex/agents/aipex-a.toml", "x\n"), "unsafe");
  assert.deepEqual(fs.readdirSync(out), []);
  fs.rmSync(path.join(w, ".codex")); put(out, "real.json", "{}\n"); fs.symlinkSync(path.join(out, "real.json"), path.join(w, "link.json"));
  refuses(() => installJsonItem(w, "link.json", HOOK), "unsafe");
  assert.equal(read(out, "real.json").toString(), "{}\n");
  for (const rel of ["../escape.json", ".codex/../../escape.json", path.join(out, "abs.json"), "./a.json", "a//b.json", ""]) refuses(() => installJsonItem(w, rel, HOOK), "unsafe");
  assert.ok(!has(base, "escape.json") && !has(out, "abs.json"));
  const home = ws(); refuses(() => installJsonItem(w, path.relative(w, path.join(home, ".codex/hooks.json")), HOOK), "unsafe");
  assert.ok(!has(home, ".codex"));
});

test("F2 an outside core.hooksPath and the Git folder are never touched by the layer", () => {
  const w = ws(); const elsewhere = ws(); spawnSync("git", ["init", "-q"], { cwd: w });
  spawnSync("git", ["config", "core.hooksPath", elsewhere], { cwd: w });
  const cfg = read(w, ".git/config"); const outside = tree(elsewhere);
  installJsonItem(w, REL, HOOK); installOwnedFile(w, ".agents/skills/aipex-s/SKILL.md", "x\n");
  removeJsonItem(w, REL, HOOK); removeOwnedFile(w, ".agents/skills/aipex-s/SKILL.md");
  assert.deepEqual(read(w, ".git/config"), cfg); assert.deepEqual(tree(elsewhere), outside);
  refuses(() => installJsonItem(w, ".git/hooks/aipex.json", HOOK), "unsafe");
  refuses(() => installOwnedFile(w, ".git/hooks/aipex-pre-commit", "#!/bin/sh\n"), "unsafe");
});

// ---- ownership manifest ---------------------------------------------------------------------------------------------

test("F2 the manifest records only what AIPEx created, with content hashes", () => {
  const w = ws(); put(w, "AGENTS.md", "mine\n");
  installJsonItem(w, REL, HOOK); installOwnedFile(w, ".codex/agents/aipex-x.toml", 'name = "x"\n');
  const m = JSON.parse(read(w, MANIFEST(w)));
  const entries = Object.values(m.entries);
  assert.equal(entries.length, 2);
  assert.ok(entries.every((e) => /^[0-9a-f]{64}$/.test(e.hash)));
  assert.ok(entries.find((e) => e.kind === "json-item").createdFile);
  assert.ok(!JSON.stringify(m).includes("mine"), "no user content in the manifest");
  assert.equal(removeOwnedFile(w, "AGENTS.md").changed, false, "a file not in the manifest is never removed");
  assert.ok(has(w, "AGENTS.md"));
  fs.writeFileSync(path.join(w, MANIFEST(w)), "{ nope");
  refuses(() => removeJsonItem(w, REL, HOOK), "malformed");
});

// ---- legacy Markdown block (install.mjs) ---------------------------------------------------------------------------

test("F2 legacy Markdown ownership keeps installer bytes and refuses malformed markers", () => {
  const begin = "<!-- aipex:begin -->"; const end = "<!-- aipex:end -->"; const text = "# mine\n";
  const installed = upsertOwnedMarkdown(text, begin, end, "rules\n");
  assert.equal(installed, "# mine\n\n<!-- aipex:begin -->\nrules\n<!-- aipex:end -->\n");
  assert.equal(removeOwnedMarkdown(installed, begin, end), text);
  refuses(() => removeOwnedMarkdown(`${begin}\nmissing end\n`, begin, end));
  refuses(() => upsertOwnedMarkdown(`${installed}${installed}`, begin, end, "x"));
});

test("F2 messages exist in English, Portuguese and Spanish for every refusal kind", () => {
  for (const kind of ["unsafe", "malformed", "conflict", "edited", "removed", "format", "busy", "io"]) {
    const e = new AdapterFileError(kind, "x.json");
    assert.equal(new Set(["en", "pt", "es"].map((l) => e.messages[l])).size, 3, kind);
    for (const l of ["en", "pt", "es"]) assert.ok(e.messages[l].includes("x.json"));
  }
});
