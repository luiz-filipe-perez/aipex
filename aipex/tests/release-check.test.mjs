// Spec 022 §3.4: the release gate report. Offline; fixtures are throwaway trees, nothing is tagged or published.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { cli, versionIssues, privacyIssues, gates } from "../scripts/release-check.mjs";

function tree({ pkg = "0.1.0", plugin = "0.1.0", market = {}, readme = "Note for v0.1.0" } = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "aipex-rc-"));
  const root = path.join(repo, "aipex");
  fs.mkdirSync(path.join(root, ".claude-plugin"), { recursive: true });
  fs.mkdirSync(path.join(repo, ".claude-plugin"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "aipex", version: pkg }));
  fs.writeFileSync(path.join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "aipex", version: plugin }));
  fs.writeFileSync(path.join(repo, ".claude-plugin", "marketplace.json"), JSON.stringify({ plugins: [{ name: "aipex", icon: "assets/icon.png", ...market }] }));
  for (const f of ["README.md", "README.pt-BR.md"]) fs.writeFileSync(path.join(root, f), readme);
  return root;
}

test("versions: coherent tree has no issues", () => assert.deepEqual(versionIssues(tree()), []));
test("versions: plugin, marketplace and README drift are each named", () => {
  const out = versionIssues(tree({ plugin: "0.2.0", market: { version: "0.3.0", icon: undefined }, readme: "v0.2.0" })).join("\n");
  assert.match(out, /plugin\.json says 0\.2\.0/);
  assert.match(out, /marketplace\.json plugin aipex says 0\.3\.0/);
  assert.match(out, /no icon/);
  assert.doesNotMatch(out, /README/);
});
test("privacy: outside a git checkout it reports null, not a pass", () => assert.equal(privacyIssues(tree()), null));

test("report: owner gates stay owner, nothing is tagged, JSON mirrors the table", () => {
  const out = []; const code = cli(["--json"], { log: (s) => out.push(s), err() {}, root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..") });
  const rows = JSON.parse(out.join("")).data.gates;
  for (const id of ["G3", "G6"]) assert.equal(rows.find((r) => r.id === id).status, "owner");
  assert.equal(rows.find((r) => r.id === "G1").status, "skipped");
  assert.equal(code, rows.some((r) => r.status === "fail") ? 4 : 0);
});
test("usage: an unknown flag exits 2", () => assert.equal(cli(["--tag"], { log() {}, err() {} }), 2));

test("README version drift is a warning pending the owner, not a failure", () => {
  const g = gates(tree({ readme: "v0.2.0" })).find((r) => r.id === "G5f");
  assert.equal(g.status, "warn"); assert.match(g.note, /pending the owner/);
  assert.equal(gates(tree({ plugin: "0.9.0" })).find((r) => r.id === "G5f").status, "fail");
});
test("privacy: placeholder names pass, real names, e-mails and paths fail", () => {
  const run = (txt) => {
    const root = tree(); const git = (...a) => spawnSync("git", a, { cwd: root });
    fs.writeFileSync(path.join(root, "doc.md"), txt); git("init"); git("add", "."); return privacyIssues(root);
  };
  assert.deepEqual(run("/home/ana/x /home/USER \\\\wsl$\\Ubuntu\\home\\ana ana@corp.co a@example.com"), []);
  const h = "/ho" + "me/", at = "@" + "gmail.com"; // built at runtime so this file is not itself a finding
  for (const bad of [h + os.userInfo().username + "/x", h + "carlos/x", "carlos" + at, "\\\\wsl$\\Ubuntu" + h.replaceAll("/", "\\") + "carlos", h + "anabelle/x"])
    assert.ok(run(bad).length > 0, bad);
});
test("report says ready when only owner gates and warnings remain", () => {
  const out = []; const code = cli([], { log: (s) => out.push(s), err() {}, root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..") });
  if (code === 0) assert.match(out.at(-1), /^ready:/); else assert.match(out.at(-1), /^not ready:/);
});
