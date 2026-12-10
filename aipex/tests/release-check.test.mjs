// Spec 022 §3.4: the release gate report. Offline; fixtures are throwaway trees, nothing is tagged or published.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { ADAPTERS } from "../scripts/lib/harness-adapters.mjs";
import { loadParity, capabilityIssues } from "../scripts/lib/parity-gate.mjs";
import { cli, parityIssues, changelogIssues, versionIssues, iconNotes, privacyIssues, placeholders, gates } from "../scripts/release-check.mjs";
import { privacyFindings } from "../scripts/lib/package-core.mjs";

const AIPEX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
test.after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
// Stand-in for the external CLIs (npm, node e2e, claude): the unit tests never run the real ones.
const fakeRun = (over = {}) => (cmd, args) => ({ code: 0, out: "", ...(over[cmd === "claude" ? "claude" : args.join(" ")] || {}) });

function tree({ pkg = "0.1.0", plugin = "0.1.0", market = {}, readme = "Note for v0.1.0", changelog } = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "aipex-rc-")); made.push(repo);
  const root = path.join(repo, "aipex");
  fs.mkdirSync(path.join(root, ".claude-plugin"), { recursive: true });
  fs.mkdirSync(path.join(repo, ".claude-plugin"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "aipex", version: pkg }));
  fs.writeFileSync(path.join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "aipex", version: plugin }));
  fs.writeFileSync(path.join(repo, ".claude-plugin", "marketplace.json"), JSON.stringify({ plugins: [{ name: "aipex", icon: "assets/icon.png", ...market }] }));
  for (const f of ["README.md", "README.pt-BR.md"]) fs.writeFileSync(path.join(root, f), readme);
  fs.writeFileSync(path.join(root, "CHANGELOG.md"), changelog ?? `# Changelog\n\n## [${pkg}] - 2026-01-01\n\n- x\n\n### Breaking / Migration\n\nNone.\n`);
  return root;
}

test("versions: coherent tree has no issues", () => assert.deepEqual(versionIssues(tree()), []));
test("versions: plugin, marketplace and README drift are each named", () => {
  const out = versionIssues(tree({ plugin: "0.2.0", market: { version: "0.3.0", icon: undefined }, readme: "v0.2.0" })).join("\n");
  assert.match(out, /plugin\.json says 0\.2\.0/);
  assert.match(out, /marketplace\.json plugin aipex says 0\.3\.0/);
  assert.doesNotMatch(out, /README|icon/);
});
test("a missing icon is a warning, never a failure (owner decision 2026-11-24)", () => {
  const root = tree({ market: { icon: undefined } });
  assert.match(iconNotes(root).join(), /no icon/);
  assert.equal(gates(root, { run: fakeRun() }).find((r) => r.id === "G5f").status, "warn");
});
test("privacy: outside a git checkout it reports null, not a pass", () => assert.equal(privacyIssues(tree()), null));

test("report on the real tree, CLIs faked: exit 0, exact gate statuses, JSON mirrors the table", () => {
  const out = []; const code = cli(["--json"], { log: (x) => out.push(x), err() {}, root: AIPEX, run: fakeRun({ claude: { missing: true, code: 127 } }) });
  const rows = JSON.parse(out.join("")).data.gates, st = (id) => rows.find((r) => r.id === id).status;
  assert.equal(code, 0);
  assert.deepEqual(rows.map((r) => r.id), ["G1", "G2", "G3", "G4", "G5a", "G5b", "G5c", "G5d", "G5e", "G5f", "G5g", "G5h", "G6"]);
  assert.deepEqual(["G1", "G3", "G4", "G6"].map(st), ["skipped", "owner", "skipped", "owner"]);
  for (const id of ["G2", "G5a", "G5b", "G5c", "G5d", "G5e"]) assert.equal(st(id), "pass", id);
  assert.ok(["pass", "warn"].includes(st("G5f")));
  assert.equal(st("G5g"), "pass");
  assert.equal(st("G5h"), "pass");
});
test("the real tree has no privacy finding (G5e is pass, not just 'no crash')", () => assert.deepEqual(privacyIssues(AIPEX), []));
test("usage: an unknown flag exits 2", () => assert.equal(cli(["--tag"], { log() {}, err() {} }), 2));

test("README version drift is a warning pending the owner, not a failure", () => {
  const g = gates(tree({ readme: "v0.2.0" }), { run: fakeRun() }).find((r) => r.id === "G5f");
  assert.equal(g.status, "warn"); assert.match(g.note, /pending the owner/);
  assert.equal(gates(tree({ plugin: "0.9.0" }), { run: fakeRun() }).find((r) => r.id === "G5f").status, "fail");
});
const at = (l, d) => l + "@" + d, h = "/ho" + "me/", cu = (n, d = "\\") => "C:" + d + "Users" + (n ? d + n : ""), wsl = (n, d = "\\", host = ".localhost") => d + d + "wsl" + host + d + "Ubuntu" + d + "home" + d + n; // built at runtime: this file is not itself a finding
const found = (t) => privacyFindings({ "a.md": placeholders(t) }).length > 0;
test("privacy: made-up names are safe (exact, anchored list)", () => {
  for (const ok of [h + "ana/x", h + "USER", h + "someone", cu("ana") + "\\x", cu(""), cu("", "\\\\"), wsl("ana"), wsl("someone", "\\\\"), wsl("bob", "\\", "$"),
    at("ana", "corp.co"), at("ana", "corp.example"), at("a", "example.com"), at("bob", "corp.com"), at("you", "foo.test"), "mailto:" + at("ana", "example.org"), "ana%40corp.example", "see <" + at("me", "example.net") + ">"])
    assert.ok(!found(ok), ok);
});
test("privacy: real names, e-mails and paths are found, even when they end like a placeholder", () => {
  for (const bad of [at("joao.silva", "gmail.com"), at("maria", "gmail.com"), at("felix", "hotmail.com"), at("abreu", "empresa.com.br"), at("joaosilva+x", "gmail.com"),
    at("test", "example.com.br"), at("me", "example.com.br"), at("user", "gmail.com"), at("ana", "gmail.com"), "mailto:" + at("maria.souza", "example.com.br"),
    at("joao", "corporativo.example.com.br"), at("joao", "corpbank.com.br"), at("joao", "foo.test.com.br"), at("jana", "corp.co"), at("ana.x", "corp.co"), "joao%40" + "gmail.com",
    h + "carlos/x", h + "anabelle/x", h + "corp-joao", h + "Joao", h + os.userInfo().username,
    cu("joaosilva"), cu("joaosilva", "\\\\"), cu("corp-joaosilva"), cu("joaosilva") + "\\Documents",
    wsl("joaosilva"), wsl("joaosilva", "\\\\"), wsl("carlos", "\\", "$")])
    assert.ok(found(bad), bad);
});
test("privacy on a git tree: a placeholder passes, a real name fails", () => {
  const run = (txt) => { const root = tree(); const git = (...a) => spawnSync("git", a, { cwd: root }); fs.writeFileSync(path.join(root, "doc.md"), txt); git("init"); git("add", "."); return privacyIssues(root); };
  assert.deepEqual(run(h + "ana/x " + at("a", "example.com")), []);
  assert.ok(run(h + "carlos/x").length > 0);
});
test("G4: claude not installed is skipped, installed but failing is a failure, working is validated", () => {
  const g4 = (over) => gates(tree(), { run: fakeRun(over) }).find((r) => r.id === "G4");
  assert.equal(g4({ claude: { missing: true, code: 127 } }).status, "skipped");
  assert.equal(g4({ claude: { code: 127, out: "/x/claude: No such file or directory" } }).status, "skipped"); // 041 R4: a wrapper that cannot run the tool is a missing tool
  const f = g4({ claude: { code: 127, out: "HOME gone" } }); assert.equal(f.status, "fail"); assert.match(f.note, /failed \(exit 127\): HOME gone/);
  assert.equal(g4({}).status, "pass");
});
test("a failing gate gives exit 4 and a 'not ready' line naming the count", () => {
  const out = []; const code = cli([], { log: (x) => out.push(x), err() {}, root: tree(), run: fakeRun({ "tests/e2e-disposable.mjs": { code: 1, out: "boom" } }) });
  assert.equal(code, 4); assert.ok(out.some((l) => /^FAIL\s+G2 /.test(l))); assert.equal(out.at(-1), "not ready: 1 gate(s) failed");
});
test("ready names every gate that was not verified (skipped, owner, warn)", () => {
  const out = []; const code = cli([], { log: (x) => out.push(x), err() {}, root: tree({ readme: "v0.2.0" }), run: fakeRun({ claude: { missing: true, code: 127 } }) });
  assert.equal(code, 0);
  assert.match(out.at(-1), /^ready: no gate failed; not verified here: G1 \(skipped\), G3 \(owner\), G4 \(skipped\), G5e \(skipped\), G5f \(warn\), G6 \(owner\)/);
});

test("changelog: the version's section needs a non-empty Breaking / Migration subsection (044 R5)", () => {
  assert.deepEqual(changelogIssues(tree()), []);
  assert.match(changelogIssues(tree({ changelog: "# Changelog\n\n## [0.2.0] - x\n\n- y\n" })).join(), /no "## \[0\.1\.0\]" section/);
  assert.match(changelogIssues(tree({ changelog: "# C\n\n## [0.1.0] - x\n\n- y\n" })).join(), /no "### Breaking \/ Migration"/);
  assert.match(changelogIssues(tree({ changelog: "# C\n\n## [0.1.0] - x\n\n### Breaking / Migration\n\n### Added\n- y\n" })).join(), /is empty/);
  // a heading of an older version does not count for this one
  assert.match(changelogIssues(tree({ changelog: "# C\n\n## [0.1.0] - x\n\n- y\n\n## [0.0.9] - w\n\n### Breaking / Migration\n\nNone.\n" })).join(), /no "### Breaking/);
  assert.equal(gates(tree({ changelog: "# C\n\n## [0.1.0] - x\n" }), { run: fakeRun() }).find((r) => r.id === "G5g").status, "fail");
  assert.equal(gates(tree(), { run: fakeRun() }).find((r) => r.id === "G5g").status, "pass");
});
test("changelog: this repository's own CHANGELOG passes the gate", () => assert.deepEqual(changelogIssues(AIPEX), []));

// F8 / 022 §3.5: a native capability declared supported without a recorded proof on the version seen refuses the release.
const clone = (o) => JSON.parse(JSON.stringify(o));
test("parity gate: the real adapters and proofs pass", () => assert.deepEqual(parityIssues(ADAPTERS, loadParity(), "en"), []));
test("parity gate MUTATION: a true flag with no proof record makes G5h fail, naming the capability, in en/pt/es, with no path", () => {
  const bad = { ...ADAPTERS, codex: { ...ADAPTERS.codex, preToolHook: true } };
  const g = gates(AIPEX, { run: fakeRun(), adapters: bad }).find((r) => r.id === "G5h");
  assert.equal(g.status, "fail");
  assert.match(g.note, /codex/); assert.match(g.note, /preToolHook/); assert.match(g.note, /hooks\.fire\.preTool/);
  for (const lang of ["en", "pt", "es"]) {
    const t = parityIssues(bad, loadParity(), lang).join("\n");
    assert.match(t, /preToolHook/, lang); assert.doesNotMatch(t, /\/home\/|\/Users\/|[A-Za-z]:\\/, lang);
  }
  assert.match(parityIssues(bad, loadParity(), "pt").join(), /declarada como suportada/);
  assert.match(parityIssues(bad, loadParity(), "es").join(), /declarada como soportada/);
  const out = []; assert.equal(cli([], { log: (x) => out.push(x), err() {}, root: AIPEX, run: fakeRun(), adapters: bad }), 4);
  assert.match(out.join("\n"), /FAIL\s+G5h/);
});
test("parity gate: a sessionStart flag needs the live fired record, a stale CLI version and a missing fixture are named", () => {
  const p = clone(loadParity());
  assert.match(parityIssues({ ...ADAPTERS, codex: { ...ADAPTERS.codex, sessionStart: true } }, p, "en").join(), /hooks\.fire\.sessionStart/);
  p.harnesses.gemini.fields["hooks.sessionContext"].cliVersion = "0.0.1";
  assert.match(parityIssues(ADAPTERS, p, "en").join(), /recorded on CLI 0\.0\.1/);
  const q = clone(loadParity()); q.harnesses.gemini.fields["hooks.file"].fixture = "gemini/nope.txt";
  assert.match(parityIssues(ADAPTERS, q, "en").join(), /fixture that is missing/);
});
test("parity gate: a native entry whose proof is unknown is refused", () => {
  const p = clone(loadParity()); p.harnesses.codex.fields["agents.file"] = "unknown";
  assert.match(parityIssues(ADAPTERS, p, "en").join(), /native\.agents/);
});

test("parity gate: every adapter is checked, with or without a parity row (cursor flag, deleted gemini row, empty block)", () => {
  const cursor = { ...ADAPTERS, cursor: { ...ADAPTERS.cursor, preToolHook: true } };
  assert.match(parityIssues(cursor, loadParity(), "en").join(), /cursor: native capability "preToolHook"/);
  assert.equal(cli([], { log() {}, err() {}, root: AIPEX, run: fakeRun(), adapters: cursor }), 4);
  const p = clone(loadParity()); delete p.harnesses.gemini;
  assert.match(parityIssues(ADAPTERS, p, "en").join(), /gemini: native capability "sessionStart"/);
  assert.equal(cli([], { log() {}, err() {}, root: AIPEX, run: fakeRun(), parity: p }), 4);
  // As in the real tree after editing the data file: the adapter table drops the unproven entries and the flag by itself.
  const dropped = { ...ADAPTERS, gemini: { ...ADAPTERS.gemini, native: {}, sessionStart: false } };
  assert.match(parityIssues(dropped, p, "en").join(), /gemini: native capability "native\.hooks"/);
  for (const empty of [{ harnesses: {} }, {}]) assert.match(parityIssues(ADAPTERS, empty, "en").join(), /codex.*native\.agents/);
});
test("parity gate: a flag that is not the boolean false counts as on; a null native entry is refused, never a TypeError", () => {
  for (const v of ["true", 1, "false", null]) {
    const bad = { ...ADAPTERS, codex: { ...ADAPTERS.codex, preToolHook: v } };
    assert.match(parityIssues(bad, loadParity(), "en").join(), /preToolHook/, String(v));
  }
  const nul = { ...ADAPTERS, codex: { ...ADAPTERS.codex, native: { weird: null } } };
  for (const [lang, re] of [["en", /not a record/], ["pt", /não é um registro/], ["es", /no es un registro/]]) assert.match(parityIssues(nul, loadParity(), lang).join(), re);
  assert.match(parityIssues({ ...ADAPTERS, codex: { ...ADAPTERS.codex, native: null } }, loadParity(), "en").join(), /"native" is not a record/);
});
test("parity gate: the proof is a non-blank file of that harness, JSON when .json, inside the fixtures folder, with a CLI version", () => {
  const fx = fs.mkdtempSync(path.join(os.tmpdir(), "aipex-fx-"));
  fs.cpSync(path.join(AIPEX, "tests/fixtures/harness"), fx, { recursive: true });
  const codes = (parity) => capabilityIssues(ADAPTERS, parity, { fixtures: fx }).map((i) => i.code);
  assert.deepEqual(codes(loadParity()), []);
  const at = (file, harness = "gemini", field = "hooks.file") => { const p = clone(loadParity()); p.harnesses[harness].fields[field].fixture = file; return codes(p); };
  assert.ok(at("codex/appserver-trusted.json").includes("BAD_FIXTURE"), "other harness");
  assert.ok(at("../../../package.json").includes("BAD_FIXTURE"), "..");
  assert.ok(at("gemini/../codex/features.txt").includes("BAD_FIXTURE"), "inner ..");
  assert.ok(at(path.join(fx, "gemini/cli-probe.txt")).includes("BAD_FIXTURE"), "absolute");
  fs.symlinkSync(path.join(fx, "codex/features.txt"), path.join(fx, "gemini/link.txt"));
  assert.ok(at("gemini/link.txt").includes("BAD_FIXTURE"), "link out");
  fs.writeFileSync(path.join(fx, "gemini/cli-probe.txt"), "\n  \n");
  assert.ok(codes(loadParity()).includes("NO_FIXTURE"), "blank");
  fs.writeFileSync(path.join(fx, "gemini/cli-probe.txt"), "x");
  fs.writeFileSync(path.join(fx, "codex/appserver-trusted.json"), "{not json");
  assert.ok(codes(loadParity()).includes("BAD_FIXTURE"), "broken JSON");
  const v = clone(loadParity()); delete v.harnesses.gemini.cliVersion; for (const f of Object.values(v.harnesses.gemini.fields)) if (f && typeof f === "object") delete f.cliVersion;
  assert.ok(capabilityIssues(ADAPTERS, v).some((i) => i.code === "NO_VERSION"), "no version");
});
