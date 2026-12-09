// Spec 022 §3.4: the release gate report. Offline; fixtures are throwaway trees, nothing is tagged or published.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { cli, changelogIssues, versionIssues, iconNotes, privacyIssues, placeholders, gates } from "../scripts/release-check.mjs";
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
  assert.deepEqual(rows.map((r) => r.id), ["G1", "G2", "G3", "G4", "G5a", "G5b", "G5c", "G5d", "G5e", "G5f", "G5g", "G6"]);
  assert.deepEqual(["G1", "G3", "G4", "G6"].map(st), ["skipped", "owner", "skipped", "owner"]);
  for (const id of ["G2", "G5a", "G5b", "G5c", "G5d", "G5e"]) assert.equal(st(id), "pass", id);
  assert.ok(["pass", "warn"].includes(st("G5f")));
  assert.equal(st("G5g"), "pass");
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
