// Parity cleanup: (1) the "edited" refusal names the direction that really ran; (2) a crash right after the ownership
// manifest is deleted leaves no empty folder behind.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { applyNativeRoles } from "../scripts/lib/native-roles.mjs";
import { AdapterFileError } from "../scripts/lib/adapter-files.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ws = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "parity-cleanup-")));
const catalog = () => JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/data/catalog.json"), "utf8"));

test("an edited role met while an INSTALL refreshes never says the uninstall stopped (en, pt, es)", () => {
  const w = ws(); const cat = catalog();
  applyNativeRoles(w, "gemini", { runtime: "/rt", catalog: cat });
  fs.appendFileSync(path.join(w, ".gemini/agents/aipex-worker.md"), "\nmy edit\n");
  for (const r of cat.rungs) if (r.id === "gemini-mid") r.model = null;
  try { applyNativeRoles(w, "gemini", { runtime: "/rt", catalog: cat }); assert.fail("expected a refusal"); }
  catch (e) {
    assert.ok(e instanceof AdapterFileError && e.kind === "edited");
    for (const lang of ["en", "pt", "es"]) assert.doesNotMatch(e.messages[lang], /uninstall|desinstala/i, lang);
  }
});

test("an edited role met during an UNINSTALL still says the uninstall stopped (en, pt, es)", () => {
  const w = ws(); const cat = catalog();
  applyNativeRoles(w, "gemini", { runtime: "/rt", catalog: cat });
  fs.appendFileSync(path.join(w, ".gemini/agents/aipex-worker.md"), "\nmy edit\n");
  try { applyNativeRoles(w, "gemini", { uninstall: true, runtime: "/rt", catalog: cat }); assert.fail("expected a refusal"); }
  catch (e) {
    assert.equal(e.kind, "edited");
    assert.match(e.messages.en, /uninstall stopped/); assert.match(e.messages.pt, /desinstalação parou/); assert.match(e.messages.es, /desinstalación se detuvo/);
  }
});

test("a crash right after the ownership manifest is deleted leaves no empty folder (gemini and codex)", () => {
  for (const harness of ["gemini", "codex"]) {
    const w = ws(); const cat = catalog();
    applyNativeRoles(w, harness, { runtime: "/rt", catalog: cat });
    const child = path.join(w, "..", `crash-${path.basename(w)}.mjs`);
    fs.writeFileSync(child, `import fs from "node:fs"; import path from "node:path";
const [LIB, w, harness, cat] = process.argv.slice(2);
for (const name of ["rmSync", "unlinkSync"]) { const o = fs[name]; fs[name] = function (...a) { const r = o.apply(this, a); if (/native-ownership\\.json$/.test(String(a[0]))) process.reallyExit(9); return r; }; }
const { applyNativeRoles } = await import((await import("node:url")).pathToFileURL(LIB).href);
applyNativeRoles(w, harness, { uninstall: true, runtime: "/rt", catalog: JSON.parse(fs.readFileSync(cat, "utf8")) });`);
    const r = spawnSync(process.execPath, [child, path.join(ROOT, "scripts/lib/native-roles.mjs"), w, harness, path.join(ROOT, "scripts/data/catalog.json")]);
    fs.rmSync(child);
    assert.equal(r.status, 9, `${harness}: the crash point was reached: ${r.stderr}`);
    const left = fs.readdirSync(w).filter((n) => n !== ".aipex" && n !== ".aipe");
    assert.deepEqual(left, [], `${harness}: no folder left behind`);
  }
});

test("a registered folder turned into a symlink out of the workspace never stops the uninstall and is never followed", () => {
  const w = ws(); const outside = ws(); const cat = catalog();
  applyNativeRoles(w, "codex", { runtime: "/rt", catalog: cat });
  applyNativeRoles(w, "gemini", { runtime: "/rt", catalog: cat });
  fs.writeFileSync(path.join(w, ".gemini/settings.json"), "{}\n");
  applyNativeRoles(w, "gemini", { uninstall: true, runtime: "/rt", catalog: cat });
  assert.ok(fs.existsSync(path.join(w, ".gemini")), ".gemini is kept: it holds a user file");
  fs.rmSync(path.join(w, ".gemini"), { recursive: true });
  fs.symlinkSync(outside, path.join(w, ".gemini"));
  fs.mkdirSync(path.join(outside, "agents"));
  applyNativeRoles(w, "codex", { uninstall: true, runtime: "/rt", catalog: cat });
  assert.ok(fs.lstatSync(path.join(w, ".gemini")).isSymbolicLink(), "the link stays");
  assert.ok(fs.existsSync(path.join(outside, "agents")), "nothing outside the workspace was touched");
  assert.ok(!fs.existsSync(path.join(w, ".aipex/native-ownership.json")), "the record is gone");
});
