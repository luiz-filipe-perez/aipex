// Spec 031: Tier 2 harnesses (Cursor, Copilot, Kimi) at the `adapter` state: usage none, no reader, null model rungs.
// Gate test (3.4 item 2), fixture hygiene (3.4 item 4), verification matrix as data (3.3, V6), V2 and V8. Invented data only.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ADAPTERS, validateAdapter } from "../scripts/lib/harness-adapters.mjs";
import { cli as routeCli } from "../scripts/route.mjs";
import { setup } from "./config-fixture.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TIER2 = ["cursor", "copilot", "kimi"];
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const catalog = () => JSON.parse(read("scripts", "data", "catalog.json"));
const matrix = () => JSON.parse(read("scripts", "data", "harness-verification.json"));
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Rows of the harness table of 027 section 7: { harness, usage, verifiedAt }. */
function readerRows(text) {
  const sec = text.slice(text.indexOf("## 7. Open questions"));
  const rows = [];
  for (const line of sec.split("\n")) {
    const c = line.split("|").map((s) => s.trim());
    const m = /^`([a-z0-9-]+)`$/.exec(c[1] || "");
    if (m) rows.push({ harness: m[1], usage: c[2].replace(/`/g, ""), verifiedAt: c[6] });
  }
  return rows;
}
/** Problems of an adapter table against the 027 section 7 rows: usage other than none needs a dated row; none carries no reader. */
function gateProblems(adapters, rows) {
  const bad = [];
  for (const [h, a] of Object.entries(adapters)) {
    if (a.usage === "none") { if (a.reader) bad.push(`${h}: none with a reader`); continue; }
    const row = rows.find((r) => r.harness === h);
    if (!row || !DATE.test(row.verifiedAt)) bad.push(`${h}: usage ${a.usage} without a dated 027 section 7 row`);
  }
  return bad;
}
/** Fixture hygiene: no email-shaped string, no token-shaped string, no absolute home path (031 3.4 item 4). */
function hygieneProblems(dir) {
  const bad = [];
  const walk = (d) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); fs.statSync(p).isDirectory() ? walk(p) : scan(p); } };
  const scan = (p) => {
    const t = fs.readFileSync(p, "utf8");
    if (/[\w.+-]+@[\w-]+\.[\w.-]+/.test(t)) bad.push(`${p}: email-shaped`);
    if (/\b(sk|ghp|gho|ghs|xox[bp]|AKIA)[-_A-Za-z0-9]{12,}|\beyJ[A-Za-z0-9_-]{15,}|\b[A-Fa-f0-9]{40,}\b/.test(t)) bad.push(`${p}: token-shaped`);
    if (/(\/home\/[a-z][\w.-]*|\/Users\/[A-Za-z][\w.-]*|[A-Za-z]:\\Users\\[A-Za-z][\w.-]*)/.test(t)) bad.push(`${p}: absolute home path`);
  };
  if (fs.existsSync(dir)) walk(dir);
  return bad;
}

test("V1/V7: cursor, copilot and kimi are adapters at usage none, no reader, valid", () => {
  for (const h of TIER2) {
    assert.ok(Object.hasOwn(ADAPTERS, h), h);
    assert.equal(ADAPTERS[h].usage, "none", h);
    assert.equal(ADAPTERS[h].reader, null, h);
    assert.deepEqual(validateAdapter(h, ADAPTERS[h]), [], h);
    assert.equal(ADAPTERS[h].install.kind, "markdown", h);
    assert.ok(ADAPTERS[h].detect.bin && ADAPTERS[h].detect.dir, h);
  }
});

test("020 4: the three catalog rungs carry model null and no launch model argument until a live check", () => {
  const cat = catalog();
  for (const h of TIER2) {
    assert.deepEqual(cat.harnesses[h].launch.model, [], h);
    assert.deepEqual(ADAPTERS[h].launch.model ?? [], [], h);
    assert.equal(cat.harnesses[h].preToolHook, false, h);
    const rungs = cat.rungs.filter((r) => r.harness === h);
    assert.deepEqual(rungs.map((r) => r.class).sort(), ["fast", "reasoning", "standard"], h);
    for (const r of rungs) assert.equal(r.model, null, r.id);
  }
});

test("3.4 item 2: gate test ties usage to a dated 027 section 7 row; mutation fails", () => {
  const rows = readerRows(read("specs", "027-usage-readers.md"));
  for (const h of TIER2) assert.ok(rows.some((r) => r.harness === h && r.usage === "none" && r.verifiedAt === "unverified"), `027 row ${h}`);
  assert.deepEqual(gateProblems(ADAPTERS, rows), []);
  const fake = { ...ADAPTERS, cursor: { ...ADAPTERS.cursor, usage: "reported", reader: { verifiedAt: "2026-01-01" } } };
  assert.equal(gateProblems(fake, rows).length, 1, "reported with no dated row");
  assert.equal(gateProblems({ ...ADAPTERS, kimi: { ...ADAPTERS.kimi, reader: { verifiedAt: "2026-01-01" } } }, rows).length, 1, "none with a reader");
});

test("3.4 item 4: fixture hygiene scan passes on the shipped fixtures and fails on a leaked identity", () => {
  assert.deepEqual(hygieneProblems(path.join(ROOT, "tests", "fixtures", "usage")), []);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "aipex-t2-fix-"));
  fs.writeFileSync(path.join(d, "ok.txt"), "plan: invented-plan\nused: 12\n");
  assert.deepEqual(hygieneProblems(d), []);
  for (const [name, text, kind] of [["a", "who: person@example.org", "email"], ["b", "key: ghp_abcdefghijklmnop1234", "token"], ["c", "file: /home/someone/.x/state", "home path"]]) {
    fs.writeFileSync(path.join(d, name), text);
    assert.ok(hygieneProblems(d).some((s) => s.includes(path.join(d, name)) && s.includes(kind.split(" ")[0])), kind);
  }
});

test("V6/3.3: the verification matrix is data; state follows the adapter; verified cells carry a date and a version", () => {
  const m = matrix();
  assert.deepEqual(Object.keys(m.harnesses).sort(), TIER2.slice().sort());
  const proofs = ["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8", "P9", "P10"];
  for (const [h, row] of Object.entries(m.harnesses)) {
    const a = ADAPTERS[h];
    const want = !a ? "absent" : a.usage === "none" ? (row.noUsableMeter ? "probed" : "adapter") : "reader";
    assert.equal(row.state, want, `${h} state follows the adapter`);
    assert.deepEqual(Object.keys(row.proofs), proofs, h);
    for (const [p, c] of Object.entries(row.proofs)) {
      assert.ok(["unverified", "verified"].includes(c.status), `${h} ${p}`);
      if (c.status === "verified") assert.ok(DATE.test(c.date) && typeof c.cliVersionSeen === "string" && c.cliVersionSeen, `${h} ${p} needs date and installation version`);
    }
    // owner-only proofs can never be verified by this repository alone (031 7): they stay unverified until a dated live check
    if (row.state === "adapter") for (const p of ["P3", "P4", "P5", "P6", "P8", "P9"]) assert.equal(row.proofs[p].status, "unverified", `${h} ${p}`);
    if (row.state !== "reader") assert.equal(a.usage, "none", h);
  }
});

test("V8: harness-adapters.mjs holds no reader command or files for the three, and none before a dated row", () => {
  const src = read("scripts", "lib", "harness-adapters.mjs");
  for (const h of TIER2) {
    const block = new RegExp(`\\n  ${h}: \\{[\\s\\S]*?\\n  \\},`).exec(src);
    assert.ok(block, h);
    assert.ok(/reader: null/.test(block[0]) && !/reader: \{/.test(block[0]), h);
  }
});

test("V2: only a null-model harness enabled gives exit 13 CATALOG_GAP and no decision; with claude enabled the null rung is skipped, never chosen", () => {
  const shipped = catalog();
  for (const h of TIER2) {
    const acct = (x) => ({ harness: x, identifier: `${x}-id`, label: `${x} plan`, billing: "subscription", answeredBy: "human" });
    const env0 = { AIPEX_NOW: "2026-11-24T14:05:00Z", AIPEX_LANG: "en" };
    // only h
    let s = setup({ "user:accounts": { accounts: [acct(h)] }, "user:catalog": shipped, "user:policy": { leadership: { harness: h } }, "ws:layout": { layout: 1 } });
    let out = [];
    let code = routeCli(["--kind", "docs", "--json"], { log: (x) => out.push(x), err: () => {}, env: { ...s.env, ...env0, AIPEX_WORKSPACE: s.ws } });
    assert.equal(code, 13, h);
    assert.equal(JSON.parse(out.join("\n")).data.id, "CATALOG_GAP", h);
    const led = path.join(s.ws, ".aipex", "router", "ledger.jsonl");
    assert.ok(!fs.existsSync(led) || !fs.readFileSync(led, "utf8").includes('"t":"decision"'), `${h} no decision line`);
    // h plus claude: the null rung is skipped, the route goes to claude
    s = setup({ "user:accounts": { accounts: [acct(h), acct("claude")] }, "user:catalog": shipped, "ws:layout": { layout: 1 } });
    out = [];
    code = routeCli(["--kind", "docs", "--json"], { log: (x) => out.push(x), err: () => {}, env: { ...s.env, ...env0, AIPEX_WORKSPACE: s.ws } });
    const env = JSON.parse(out.join("\n"));
    assert.equal(code, 0, `${h}: ${out.join("\n").slice(0, 300)}`);
    assert.equal(env.data.harness, "claude", `${h} not chosen`);
    assert.ok(env.data.model, `${h} a verified model was chosen`);
  }
});
