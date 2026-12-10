// Spec 046 (slice F1): the parity contract as data. Every native field of Codex and Gemini carries a CLI version, a date, a probe
// command and a fixture recorded from the live CLI in a throwaway HOME; everything else is "unknown" and keeps the Markdown fallback.
// Nothing in the adapter table may change behaviour in this slice (preToolHook and sessionStart stay false until F2 to F4).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ADAPTERS } from "../scripts/lib/harness-adapters.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIX = path.join(ROOT, "tests", "fixtures", "harness");
const DATA = path.join(ROOT, "scripts", "data", "harness-verification.json");
const load = () => JSON.parse(fs.readFileSync(DATA, "utf8")).parity;
const readFix = (rel) => fs.readFileSync(path.join(FIX, rel), "utf8");
const readJson = (rel) => JSON.parse(readFix(rel));
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATUS = ["native", "unsupported"];
const EVIDENCE = ["live", "binary-schema", "binary-strings", "shipped-docs"];
const REQUIRED = {
  codex: ["hooks.file", "hooks.events", "hooks.input", "hooks.deny", "hooks.sessionContext", "hooks.trust", "hooks.exitCode2", "agents.file", "agents.model", "agents.effort", "skills.roots", "plugin.cli", "plugin.hooks", "mcp.cli"],
  gemini: ["hooks.file", "hooks.events", "hooks.input", "hooks.deny", "hooks.sessionContext", "hooks.trust", "hooks.exitCode2", "agents.file", "agents.model", "agents.effort", "skills.roots", "extension.validate", "mcp.cli"],
};

// F4: a REAL fired-hook record, present only once one was captured (the flag it allows is gated on it in harness-adapters.mjs).
const OPTIONAL = ["hooks.fire.sessionStart", "hooks.fire.preTool"];

/** Problems of a parity block (`[]` when sound): schema, required fields, dated proofs, existing and non-empty fixtures. */
export function parityProblems(p, fixDir = FIX) {
  const bad = [];
  if (!p || p.schema !== "aipex/harness-parity/1") return ["schema must be aipex/harness-parity/1"];
  if (JSON.stringify(Object.keys(p.harnesses || {}).sort()) !== JSON.stringify(["codex", "gemini"])) bad.push("harnesses must be codex and gemini");
  for (const [h, row] of Object.entries(p.harnesses || {})) {
    if (typeof row.cliVersion !== "string" || !/^\d+\.\d+\.\d+/.test(row.cliVersion)) bad.push(`${h}: cliVersion`);
    const fields = row.fields || {};
    for (const k of REQUIRED[h] || []) if (!Object.hasOwn(fields, k)) bad.push(`${h}: missing field ${k}`);
    for (const k of Object.keys(fields)) if (!(REQUIRED[h] || []).includes(k) && !OPTIONAL.includes(k)) bad.push(`${h}: unexpected field ${k}`);
    for (const [k, c] of Object.entries(fields)) {
      const at = `${h} ${k}`;
      if (c === "unknown") continue;
      if (!c || typeof c !== "object") { bad.push(`${at}: must be "unknown" or a record`); continue; }
      if (!STATUS.includes(c.status)) bad.push(`${at}: status ${c.status}`);
      if (c.cliVersion !== row.cliVersion) bad.push(`${at}: cliVersion must equal the harness version seen`);
      if (!DATE.test(c.verifiedAt || "") || Number.isNaN(Date.parse(c.verifiedAt))) bad.push(`${at}: verifiedAt`);
      if (!EVIDENCE.includes(c.evidence)) bad.push(`${at}: evidence`);
      if (typeof c.probe !== "string" || !c.probe.trim()) bad.push(`${at}: probe command`);
      if (typeof c.value !== "string" || !c.value.trim()) bad.push(`${at}: value`);
      if (typeof c.fixture !== "string" || !c.fixture.startsWith(`${h}/`) || c.fixture.includes("..")) bad.push(`${at}: fixture path`);
      else {
        const f = path.join(fixDir, c.fixture);
        if (!fs.existsSync(f) || !fs.statSync(f).isFile() || fs.statSync(f).size === 0) bad.push(`${at}: fixture ${c.fixture} missing or empty`);
      }
    }
  }
  return bad;
}
/** An adapter may declare a native hook only when the matching field is native and proven. */
export function adapterGateProblems(adapters, p) {
  const bad = [];
  for (const h of ["codex", "gemini"]) {
    const a = adapters[h]; const f = p.harnesses[h].fields;
    const fired = (ev) => f[`hooks.fire.${ev}`]?.status === "native" && f[`hooks.fire.${ev}`]?.evidence === "live";
    if (a.preToolHook === true && !(f["hooks.deny"]?.status === "native" && f["hooks.trust"]?.status === "native")) bad.push(`${h}: preToolHook without a native hooks.deny and hooks.trust proof`);
    if (a.preToolHook === true && !fired("preTool")) bad.push(`${h}: preToolHook without a real fired-hook record (hooks.fire.preTool, evidence live)`);
    if (a.sessionStart === true && f["hooks.sessionContext"]?.status !== "native") bad.push(`${h}: sessionStart without a native hooks.sessionContext proof`);
    if (a.sessionStart === true && !fired("sessionStart")) bad.push(`${h}: sessionStart without a real fired-hook record (hooks.fire.sessionStart, evidence live)`);
  }
  return bad;
}

test("046 R3: the parity block is sound: schema, required fields, dated proofs, existing fixtures", () => {
  assert.deepEqual(parityProblems(load()), []);
});

test("046 R3: unverified fields are explicitly unknown (the plan's open facts stay open)", () => {
  const c = load().harnesses.codex.fields;
  for (const k of ["hooks.exitCode2", "agents.model", "agents.effort"]) assert.equal(c[k], "unknown", k);
  assert.equal(load().harnesses.gemini.fields["agents.effort"].status, "unsupported");
  assert.equal(load().harnesses.codex.fields["plugin.hooks"].status, "unsupported");
});

test("046 R3: the validator fails closed: each mutation of a good record is caught", () => {
  const mutate = (fn) => { const p = structuredClone(load()); fn(p); return parityProblems(p); };
  assert.ok(mutate((p) => { p.harnesses.codex.fields["hooks.file"].fixture = "codex/nope.json"; }).some((x) => /fixture/.test(x)));
  assert.ok(mutate((p) => { delete p.harnesses.gemini.fields["hooks.deny"].probe; }).some((x) => /probe/.test(x)));
  assert.ok(mutate((p) => { p.harnesses.gemini.fields["hooks.deny"].verifiedAt = "yesterday"; }).some((x) => /verifiedAt/.test(x)));
  assert.ok(mutate((p) => { p.harnesses.codex.fields["agents.model"] = { status: "native" }; }).some((x) => /agents\.model/.test(x)));
  assert.ok(mutate((p) => { p.harnesses.codex.fields["hooks.file"].cliVersion = "0.1.0"; }).some((x) => /cliVersion/.test(x)));
  assert.ok(mutate((p) => { delete p.harnesses.codex.fields["skills.roots"]; }).some((x) => /missing field/.test(x)));
  assert.ok(mutate((p) => { p.schema = "x"; }).length > 0);
});

test("046 R3: every fixture named in the data is read and says what the field claims (Codex)", () => {
  const trusted = readJson("codex/appserver-trusted.json");
  const untrusted = readJson("codex/appserver-untrusted.json");
  assert.match(trusted.initialize.userAgent, new RegExp(`/${load().harnesses.codex.cliVersion.replaceAll(".", "\\.")} `));
  const hooks = trusted.hooks.data[0].hooks;
  assert.deepEqual(hooks.map((h) => h.eventName).sort(), ["preToolUse", "sessionStart"]);
  for (const h of hooks) { assert.equal(h.source, "project"); assert.equal(h.trustStatus, "untrusted"); assert.match(h.sourcePath, /^<tmp>\/proj\/\.codex\/hooks\.json$/); }
  assert.equal(hooks.find((h) => h.eventName === "preToolUse").matcher, "Bash");
  assert.deepEqual(untrusted.hooks.data[0].hooks, []);
  for (const j of [trusted, untrusted]) {
    const s = j.skills.data[0].skills.find((x) => x.name === "demo-skill");
    assert.equal(s.scope, "repo"); assert.match(s.path, /\.agents\/skills\/demo-skill\/SKILL\.md$/);
  }
  const pre = readJson("codex/pre-tool-use.output.schema.json");
  assert.deepEqual(pre.definitions.PreToolUsePermissionDecisionWire.enum, ["allow", "deny", "ask"]);
  assert.ok(pre.definitions.PreToolUseHookSpecificOutputWire.properties.permissionDecisionReason);
  const preIn = readJson("codex/pre-tool-use.input.schema.json");
  for (const k of ["tool_name", "tool_input", "session_id", "cwd", "hook_event_name"]) assert.ok(preIn.required.includes(k), k);
  assert.equal(preIn.properties.hook_event_name.const, "PreToolUse");
  assert.equal(readJson("codex/session-start.input.schema.json").properties.hook_event_name.const, "SessionStart");
  assert.ok(readJson("codex/session-start.output.schema.json").definitions.SessionStartHookSpecificOutputWire.properties.additionalContext);
  assert.match(readFix("codex/features.txt"), /^plugin_hooks\s+removed\s+false$/m);
  assert.match(readFix("codex/features.txt"), /^hooks\s+stable\s+true$/m);
  assert.match(readFix("codex/agent-role-loader-strings.txt"), /must define `developer_instructions`/);
  assert.match(readFix("codex/help-mcp-plugin.txt"), /codex mcp --help[\s\S]*list[\s\S]*codex plugin --help[\s\S]*marketplace/);
});

test("046 R3: every fixture named in the data is read and says what the field claims (Gemini)", () => {
  const probe = readFix("gemini/cli-probe.txt");
  const [untrusted, trusted] = probe.split("=== trusted: skills list --all");
  assert.match(untrusted, /Project hooks disabled because the folder is not trusted/);
  assert.match(untrusted, /Skipping project agents due to untrusted folder/);
  assert.match(untrusted, /demo: echo x \(stdio\) - Disabled/);
  assert.doesNotMatch(untrusted, /shared-skill|gem-skill/);
  assert.match(trusted, /gem-skill \[Enabled\][\s\S]*\.gemini\/skills\/gem-skill\/SKILL\.md/);
  assert.match(trusted, /shared-skill \[Enabled\][\s\S]*\.agents\/skills\/shared-skill\/SKILL\.md/);
  assert.match(probe, /Extension <tmp>\/ext has been successfully validated/);
  const hooks = readFix("gemini/hooks-reference-excerpt.md");
  for (const w of ["BeforeTool", "SessionStart", "hook_event_name", "Exit Code 2", "`\"deny\"`", "additionalContext"]) assert.ok(hooks.includes(w), w);
  const agents = readFix("gemini/subagents-excerpt.md");
  assert.match(agents, /^model: /m);
  assert.match(agents, /\.gemini\/agents\/\*\.md/);
  assert.doesNotMatch(agents, /effort|reasoning/i);
  assert.ok(fs.existsSync(path.join(FIX, "gemini", "probe-cli.sh")) && fs.existsSync(path.join(FIX, "codex", "probe-appserver.mjs")));
});

test("046 R4: fixtures carry no absolute home path, email or token (public repo)", () => {
  const bad = [];
  const walk = (d) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); fs.statSync(p).isDirectory() ? walk(p) : scan(p); } };
  const scan = (p) => {
    const t = fs.readFileSync(p, "utf8");
    if (/[\w.+-]+@[\w-]+\.[\w.-]+/.test(t)) bad.push(`${p}: email-shaped`);
    if (/\b(sk|ghp|gho|ghs|xox[bp]|AKIA)[-_A-Za-z0-9]{12,}|\beyJ[A-Za-z0-9_-]{15,}|\b[A-Fa-f0-9]{40,}\b/.test(t)) bad.push(`${p}: token-shaped`);
    if (/(\/home\/[a-z][\w.-]*|\/Users\/[A-Za-z][\w.-]*|[A-Za-z]:\\Users\\[A-Za-z][\w.-]*|\/tmp\/agr-)/.test(t)) bad.push(`${p}: absolute machine path`);
  };
  walk(FIX);
  assert.deepEqual(bad, []);
});

test("046 F1/F2: Codex and Gemini keep the Markdown fallback while native descriptors stay inert", () => {
  for (const h of ["codex", "gemini"]) {
    assert.equal(ADAPTERS[h].preToolHook, false, `${h} preToolHook`);
    assert.equal(ADAPTERS[h].sessionStart, h === "gemini", `${h} sessionStart: true only with a real fired-hook record`);
    assert.equal(ADAPTERS[h].install.kind, "markdown", h);
    assert.equal(ADAPTERS[h].usage, "none", h);
  }
  assert.deepEqual(ADAPTERS.codex.install, { kind: "markdown", file: "AGENTS.md" });
  assert.deepEqual(ADAPTERS.gemini.install, { kind: "markdown", file: "GEMINI.md" });
  assert.deepEqual(ADAPTERS.codex.launch.command, ["codex", "exec"]);
  assert.deepEqual(ADAPTERS.gemini.launch.command, ["gemini"]);
  assert.deepEqual(ADAPTERS.gemini.launch.effort, { how: "none" });
  assert.deepEqual(Object.keys(ADAPTERS.codex).sort(), ["detect", "fallback", "install", "launch", "native", "preToolHook", "reader", "sessionStart", "usage"]);
  assert.deepEqual(Object.keys(ADAPTERS.gemini).sort(), ["detect", "fallback", "install", "launch", "native", "preToolHook", "reader", "sessionStart", "usage"]);
  assert.deepEqual(adapterGateProblems(ADAPTERS, load()), []);
});

test("046 R5: the gate refuses an adapter that flips a hook flag without a native proof (mutation)", () => {
  const flipped = structuredClone(ADAPTERS); flipped.gemini.preToolHook = true;
  assert.ok(adapterGateProblems(flipped, load()).some((x) => /gemini: preToolHook without a real fired-hook record/.test(x)), "no real PreTool/BeforeTool firing was recorded, so the gate refuses the flip");
  const p = structuredClone(load()); p.harnesses.gemini.fields["hooks.deny"] = "unknown";
  assert.ok(adapterGateProblems(flipped, p).some((x) => /gemini: preToolHook/.test(x)));
  const flipped2 = structuredClone(ADAPTERS); flipped2.codex.sessionStart = true;
  const p2 = structuredClone(load()); p2.harnesses.codex.fields["hooks.sessionContext"] = "unknown";
  assert.ok(adapterGateProblems(flipped2, p2).some((x) => /codex: sessionStart/.test(x)));
  // F4 part 2: Gemini's session start has a real record, Codex's does not.
  assert.ok(adapterGateProblems(flipped2, load()).some((x) => /codex: sessionStart without a real fired-hook record/.test(x)));
  const noFire = structuredClone(load()); delete noFire.harnesses.gemini.fields["hooks.fire.sessionStart"];
  assert.ok(adapterGateProblems(ADAPTERS, noFire).some((x) => /gemini: sessionStart without a real fired-hook record/.test(x)), "removing the record makes the true flag fail");
});
