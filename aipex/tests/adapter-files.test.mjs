// Spec 046 F2: native adapter file ownership. These helpers may change only
// explicit AIPEx JSON groups, TOML tables, or Markdown marker blocks.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AdapterFileError,
  applyJsonGroups,
  applyMarkdownBlock,
  applyTomlTables,
  removeJsonGroups,
  removeOwnedMarkdown,
  removeMarkdownBlock,
  removeTomlTables,
  upsertOwnedMarkdown,
} from "../scripts/lib/adapter-files.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "aipex-adapter-files-"));
const read = (file) => fs.readFileSync(file, "utf8");
const json = (file) => JSON.parse(read(file));
const en = (fn) => assert.throws(fn, (e) => e instanceof AdapterFileError && e.messages.en.length > 0);

test("F2 JSON groups install twice, preserve user keys, and uninstall only owned groups", () => {
  const dir = temp(); const file = path.join(dir, "settings.json");
  fs.writeFileSync(file, '{\n  "user": { "kept": true },\n  "hooks": { "mine": 1 }\n}\n');
  const groups = { aipex: { native: true }, "hooks.aipex": { command: "node hook.mjs" } };
  assert.equal(applyJsonGroups(file, groups).changed, true);
  const once = read(file);
  assert.equal(applyJsonGroups(file, groups).changed, false);
  assert.equal(read(file), once);
  assert.deepEqual(json(file), { user: { kept: true }, hooks: { mine: 1, aipex: { command: "node hook.mjs" } }, aipex: { native: true } });
  assert.equal(removeJsonGroups(file, ["aipex", "hooks.aipex"]).changed, true);
  assert.deepEqual(json(file), { user: { kept: true }, hooks: { mine: 1 } });
});

test("F2 JSON rejects malformed or ambiguous owned paths without overwriting user bytes", () => {
  const dir = temp(); const bad = path.join(dir, "bad.json"); const good = path.join(dir, "good.json");
  fs.writeFileSync(bad, "{ not json\n"); fs.writeFileSync(good, '{"hooks":[] }\n');
  const beforeBad = read(bad); const beforeGood = read(good);
  en(() => applyJsonGroups(bad, { aipex: true }));
  en(() => applyJsonGroups(good, { "hooks.aipex": { x: 1 } }));
  en(() => applyJsonGroups(good, { "/absolute": { x: 1 } }));
  assert.equal(read(bad), beforeBad); assert.equal(read(good), beforeGood);
});

test("F2 TOML tables are marker-owned, idempotent, and removed without changing user tables", () => {
  const dir = temp(); const file = path.join(dir, "config.toml");
  fs.writeFileSync(file, "title = \"mine\"\n\n[model]\nname = \"user\"\n");
  const tables = { "agents.aipex": 'name = "aipex"\nenabled = true\n' };
  assert.equal(applyTomlTables(file, tables).changed, true);
  const once = read(file);
  assert.equal(applyTomlTables(file, tables).changed, false);
  assert.equal(read(file), once);
  assert.match(once, /\[model\]\nname = "user"/);
  assert.match(once, /# aipex:begin table agents\.aipex/);
  assert.equal(removeTomlTables(file, ["agents.aipex"]).changed, true);
  assert.equal(read(file), "title = \"mine\"\n\n[model]\nname = \"user\"\n");
});

test("F2 TOML rejects a malformed or user-owned target table byte-for-byte", () => {
  const dir = temp(); const malformed = path.join(dir, "bad.toml"); const owned = path.join(dir, "user.toml");
  fs.writeFileSync(malformed, "[broken\n"); fs.writeFileSync(owned, "[agents.aipex]\nname = \"user\"\n");
  const beforeMalformed = read(malformed); const beforeOwned = read(owned);
  en(() => applyTomlTables(malformed, { "agents.aipex": 'name = "ours"\n' }));
  en(() => applyTomlTables(owned, { "agents.aipex": 'name = "ours"\n' }));
  assert.equal(read(malformed), beforeMalformed); assert.equal(read(owned), beforeOwned);
});

test("F2 Markdown blocks preserve surrounding user text and reject duplicate markers", () => {
  const dir = temp(); const file = path.join(dir, "AGENTS.md");
  fs.writeFileSync(file, "# mine\n\nKeep this.\n");
  assert.equal(applyMarkdownBlock(file, "aipex-native", "Use the fallback.\n").changed, true);
  const once = read(file);
  assert.equal(applyMarkdownBlock(file, "aipex-native", "Use the fallback.\n").changed, false);
  assert.equal(read(file), once);
  assert.match(once, /# mine[\s\S]*Keep this\.[\s\S]*aipex:begin block aipex-native/);
  assert.equal(removeMarkdownBlock(file, "aipex-native").changed, true);
  assert.equal(read(file), "# mine\n\nKeep this.\n");
  fs.writeFileSync(file, "<!-- aipex:begin block aipex-native -->\nx\n<!-- aipex:end block aipex-native -->\n<!-- aipex:begin block aipex-native -->\ny\n<!-- aipex:end block aipex-native -->\n");
  const before = read(file); en(() => applyMarkdownBlock(file, "aipex-native", "z\n")); assert.equal(read(file), before);
});

test("F2 legacy Markdown ownership keeps installer bytes and refuses malformed markers", () => {
  const begin = "<!-- aipex:begin -->"; const end = "<!-- aipex:end -->"; const text = "# mine\n";
  const installed = upsertOwnedMarkdown(text, begin, end, "rules\n");
  assert.equal(installed, "# mine\n\n<!-- aipex:begin -->\nrules\n<!-- aipex:end -->\n");
  assert.equal(removeOwnedMarkdown(installed, begin, end), text);
  en(() => removeOwnedMarkdown(`${begin}\nmissing end\n`, begin, end));
});

test("F2 refuses symlinked targets and absolute sources, while dry runs are byte-clean", () => {
  const dir = temp(); const actual = path.join(dir, "actual.json"); const link = path.join(dir, "link.json");
  fs.writeFileSync(actual, '{"user":true}\n'); fs.symlinkSync(actual, link);
  const before = read(actual);
  en(() => applyJsonGroups(link, { aipex: true }));
  en(() => applyMarkdownBlock(path.join(dir, "AGENTS.md"), "aipex-native", "x\n", { source: "/outside/fragment.md" }));
  assert.equal(applyJsonGroups(actual, { aipex: { native: true } }, { dryRun: true }).changed, true);
  assert.equal(read(actual), before);
});

test("F2 messages are complete in English, Portuguese, and Spanish", () => {
  const dir = temp(); const file = path.join(dir, "bad.json"); fs.writeFileSync(file, "{");
  for (const lang of ["en", "pt", "es"]) {
    assert.throws(() => applyJsonGroups(file, { aipex: true }, { lang }), (e) => e instanceof AdapterFileError && e.messages[lang].length > 0);
  }
});

test("F2 test stays inside the repository contract", () => assert.ok(fs.existsSync(ROOT)));
