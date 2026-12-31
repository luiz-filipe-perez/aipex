// Spec 044 R13: updating over an older release moves the Claude plugin to the new version; a failing `claude` step is never "Done".
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run, applyClaude } from "../install.mjs";
import { skipWin } from './_platform.mjs';
const WHY_SH = 'the fake CLI is a POSIX sh script; Windows cannot run it, so this path is not exercised there';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
process.env.HOME = process.env.USERPROFILE = tmp("aipex-cu-home-");
process.env.AIPEX_HOME = tmp("aipex-cu-ah-");
process.env.GIT_CONFIG_NOSYSTEM = "1";
process.env.GIT_CONFIG_GLOBAL = path.join(process.env.AIPEX_HOME, "gitconfig");
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, "");

const CFG = tmp("aipex-cu-cfg-");
process.env.CLAUDE_CONFIG_DIR = CFG;
const SETTINGS = path.join(CFG, "settings.json");
const BIN = tmp("aipex-cu-bin-");
const STATE = path.join(BIN, "state");
// A stand-in for the Claude CLI that mimics what the real one (2.1.341) does: `marketplace add` refuses a ref that differs from the settings entry, `install` of an installed plugin is a no-op, `update` moves it.
fs.writeFileSync(path.join(BIN, "claude"), `#!/bin/sh
S="${STATE}"; mkdir -p "$S"; echo "$*" >> "$S/calls"
[ "$1" = "--version" ] && { echo "2.1.341 (Claude Code)"; exit 0; }
[ -n "$FAKE_FAIL" ] && [ "$FAKE_FAIL" = "$2 $3" ] && { echo "boom" >&2; exit 3; }
case "$2 $3" in
  "marketplace add")
    want="\${4#*#}"
    have=$(node -e 'try{console.log(JSON.parse(require("fs").readFileSync(process.env.CLAUDE_CONFIG_DIR+"/settings.json")).extraKnownMarketplaces.aipex.source.ref||"")}catch{console.log("")}')
    if [ -n "$have" ] && [ "$have" != "$want" ]; then echo "Cannot add marketplace: its source doesn't match its extraKnownMarketplaces entry" >&2; exit 1; fi
    echo "$want" > "$S/market"; exit 0;;
  "install aipex@aipex") [ -f "$S/plugin" ] || cat "$S/market" > "$S/plugin"; exit 0;;
  "update aipex@aipex") cat "$S/market" > "$S/plugin"; exit 0;;
esac
exit 0
`, { mode: 0o755 });
process.env.PATH = BIN + path.delimiter + process.env.PATH;

const settings = (extra) => ({ foo: 1, extraKnownMarketplaces: { other: { source: { source: "github", repo: "x/y" } }, aipex: { source: { source: "github", repo: "luiz-filipe-perez/aipex", ref: "aipex-v0.3.0" } }, ...extra } });
function reset(s) {
  fs.rmSync(STATE, { recursive: true, force: true });
  fs.mkdirSync(STATE, { recursive: true });
  fs.writeFileSync(path.join(STATE, "market"), "aipex-v0.3.0");
  fs.writeFileSync(path.join(STATE, "plugin"), "aipex-v0.3.0");
  fs.writeFileSync(SETTINGS, JSON.stringify(s, null, 2));
}
const plugin = () => fs.readFileSync(path.join(STATE, "plugin"), "utf8").trim();
const opts = (log) => ({ log, origin: { source: "tag", ref: "aipex-v0.4.0" }, scope: "project", workspace: os.tmpdir(), dry: false, uninstall: false, code: 0 });
const MSG = { run: "run", dry: "d", claudeMissing: "m", guardNote: "g", unplugin: "u", marketFix: "fix {file}: {from} -> {to}", claudeFailed: "FAILED {cmd} {code}" };

test("a refused marketplace add over the old ref ends on the new plugin version, touching only the aipex entry", { skip: skipWin(WHY_SH) }, () => {
  reset(settings());
  const l = [];
  const o = opts((s) => l.push(s));
  applyClaude(o, MSG);
  assert.equal(plugin(), "aipex-v0.4.0");
  assert.equal(o.code, 0);
  const s = JSON.parse(fs.readFileSync(SETTINGS, "utf8"));
  assert.equal(s.extraKnownMarketplaces.aipex.source.ref, "aipex-v0.4.0");
  assert.deepEqual(s.extraKnownMarketplaces.other, { source: { source: "github", repo: "x/y" } });
  assert.equal(s.foo, 1);
  assert.ok(l.some((x) => x === `fix ${SETTINGS}: aipex-v0.3.0 -> aipex-v0.4.0`));
});

test("an entry for another repository is never touched, and the refusal is reported, not hidden", { skip: skipWin(WHY_SH) }, () => {
  reset(settings({ aipex: { source: { source: "github", repo: "someone/else", ref: "v1" } } }));
  const before = fs.readFileSync(SETTINGS, "utf8");
  const l = [];
  const o = opts((s) => l.push(s));
  applyClaude(o, MSG);
  assert.equal(fs.readFileSync(SETTINGS, "utf8"), before);
  assert.equal(o.code, 1);
  assert.ok(l.some((x) => x.startsWith("FAILED claude plugin marketplace add")));
  assert.equal(plugin(), "aipex-v0.3.0");
});

for (const lang of ["en", "pt", "es"]) {
  test(`a failing claude step exits non-zero, names the command and never prints Done (${lang})`, { skip: skipWin(WHY_SH) }, () => {
    reset(settings());
    const ws = tmp("aipex-cu-ws-");
    fs.mkdirSync(path.join(ws, ".aipe"));
    process.env.FAKE_FAIL = "update aipex@aipex";
    const l = [];
    try { assert.notEqual(run(["--workspace", ws, "--harness", "claude", "--lang", lang], (s) => l.push(s)), 0); }
    finally { delete process.env.FAKE_FAIL; }
    const t = l.join("\n");
    assert.match(t, /claude plugin update aipex@aipex/);
    assert.match(t, { en: /plugin step failed/, pt: /passo do plugin do Claude Code falhou/, es: /falló el paso del plugin/ }[lang]);
    assert.doesNotMatch(t, /^(Done\.|Pronto\.|Listo\.)$/m);
  });
}

test("settings.json as a symlink to a file outside the config dir: the real file is rewritten, the link stays a link", { skip: skipWin(WHY_SH) }, () => {
  const shared = tmp("aipex-cu-shared-");
  const real = path.join(shared, "settings.json");
  reset(settings());
  fs.rmSync(SETTINGS);
  fs.writeFileSync(real, JSON.stringify(settings(), null, 2));
  fs.symlinkSync(real, SETTINGS);
  const l = [];
  const o = opts((s) => l.push(s));
  try {
    applyClaude(o, MSG);
    assert.equal(plugin(), "aipex-v0.4.0");
    assert.equal(o.code, 0);
    assert.ok(fs.lstatSync(SETTINGS).isSymbolicLink());
    assert.equal(fs.readlinkSync(SETTINGS), real);
    const s = JSON.parse(fs.readFileSync(real, "utf8"));
    assert.equal(s.extraKnownMarketplaces.aipex.source.ref, "aipex-v0.4.0");
    assert.equal(s.foo, 1);
    assert.deepEqual(s.extraKnownMarketplaces.other, { source: { source: "github", repo: "x/y" } });
    assert.ok(l.some((x) => x === `fix ${fs.realpathSync(real)}: aipex-v0.3.0 -> aipex-v0.4.0`));
  } finally { fs.rmSync(SETTINGS, { force: true }); }
});

for (const lang of ["en", "pt", "es"]) {
  test(`a refused settings write never throws: one line says what to edit by hand, exit 1, no Done (${lang})`, { skip: skipWin(WHY_SH) }, () => {
    reset(settings());
    fs.rmSync(SETTINGS);
    fs.mkdirSync(SETTINGS); // not a regular file
    const ws = tmp("aipex-cu-ws-");
    fs.mkdirSync(path.join(ws, ".aipe"));
    const l = [];
    try {
      let code;
      assert.doesNotThrow(() => { code = run(["--workspace", ws, "--harness", "claude", "--lang", lang], (s) => l.push(s)); });
      assert.equal(code, 1);
    } finally { fs.rmSync(SETTINGS, { recursive: true, force: true }); }
    const t = l.join("\n");
    assert.match(t, new RegExp(SETTINGS.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(t, /extraKnownMarketplaces > aipex > source > ref/);
    assert.match(t, { en: /Edit it by hand/, pt: /Edite voce mesmo/, es: /Edítala tú mismo/ }[lang]);
    assert.doesNotMatch(t, /^(Done\.|Pronto\.|Listo\.)$/m);
  });
}
