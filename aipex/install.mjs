#!/usr/bin/env node
// AIPEx installer. Node >= 18, no dependencies.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { aipeDir, stateDir, userDir, wsPath, runtimeDir as runtimeDirOf, runtimeDisplay, runtimeShell, assertWritable, inside } from "./scripts/lib/paths.mjs";
import { writeGuarded, removeGuarded, removeEmptyDir, removeListed } from "./scripts/lib/safe-fs.mjs";
import { MD_BEGIN, MD_END, SH_BEGIN, SH_END, stripBlock, upsertBlock } from "./scripts/lib/blocks.mjs";
import { cli as migrateCli, migrateLayers, IGNORED } from "./scripts/migrate.mjs";
import { cli as configCli } from "./scripts/config.mjs";
import { cli as manageCli, COMMANDS as MANAGE } from "./scripts/config-cmd.mjs";
import { cli as limitsCli } from "./scripts/limits.mjs";
import { cli as roleAssertCli } from "./scripts/role-assert.mjs";
import { cli as doctorCli } from "./scripts/doctor.mjs";
import { cli as hintsCli } from "./scripts/hints.mjs";
import { cli as reportCli } from "./scripts/report.mjs";
import { cli as agentisticsCli } from "./scripts/agentistics.mjs";
import { cli as handoffCli } from "./scripts/handoff.mjs";
import { cli as routeCli } from "./scripts/route.mjs";
import { cli as catalogCli } from "./scripts/catalog.mjs";
import { cli as initCli } from "./scripts/init.mjs";
import { cli as pauseCli } from "./scripts/pause.mjs";
import { cli as adjustCli } from "./scripts/adjust.mjs";
import { cli as accountCli } from "./scripts/account.mjs";
import { cli as cortexCli } from "./scripts/cortex.mjs";
import { cli as statusCli } from "./scripts/status.mjs";
import { cli as spendCli } from "./scripts/spend.mjs";
import { cli as syncUpstreamCli } from "./scripts/sync-upstream.mjs";
import { cli as packageCli } from "./scripts/package.mjs";
import { cli as valueCli } from "./scripts/value.mjs";
import { cli as learnCli } from "./scripts/learn.mjs";
import { cli as runtimeGcCli } from "./scripts/runtime-gc.mjs";
import { cli as releaseCheckCli } from "./scripts/release-check.mjs";
import { recordInstallPin, recordGuardPin, removeUninstallPin, peekRemainingPins } from "./scripts/lib/runtime-pins.mjs";
import { atomicWriteJson } from "./scripts/lib/common-workspace.mjs";
import { ADAPTERS } from "./scripts/lib/harness-adapters.mjs";

const ALPHA_HARNESSES = ["cursor", "copilot", "kimi"]; // owner cannot test these yet (2026-12-02)
import crypto from "node:crypto";

export { MD_BEGIN, MD_END, SH_BEGIN, SH_END, stripBlock, upsertBlock, removeListed };

const MOD_DIR = path.dirname(fileURLToPath(import.meta.url));
const MARKET = "luiz-filipe-perez/aipex";
const PLUGIN = "aipex@aipex";

export class UsageError extends Error {
  constructor(m) { super(m); this.code = 2; }
}

const T = {
  en: {
    claudeMissing: "claude CLI not found. Run these commands yourself:",
    wrote: "wrote", removed: "removed block from", unchanged: "unchanged", deleted: "deleted",
    noAipe: "AIPe workspace not found (no .aipe/ here); only the plugin and AGENTS.md/GEMINI.md blocks are handled.",
    noGit: "not a git repository; pair guard hook skipped.",
    alpha: "alpha: not tested on a real install yet (docs/OWNER/ROTEIRO-HARNESSES.md).",
    dry: "[dry-run]", done: "Done.", donePending: "Done, but the plugin step is pending: run the claude commands above.", noWs: "workspace folder not found", nextMigrate: "Next: aipex migrate --workspace", unknownHarness: "unknown harness",
    cfg: "created config", run: "running", runtime: "copied runtime to",
    hookOutside: "core.hooksPath points outside this repository ({dir}); left untouched. To enable the pair guard, add this line to your pre-commit hook yourself:",
    hookForeign: "the existing pre-commit hook is not a shell script; left untouched.",
    unplugin: "To remove the Claude Code plugin run:",
    badFlag: "unknown option", needValue: "option needs a value",
    kept: "kept", keptWhy: "(user data; --uninstall --purge removes it while unmodified)", edited: "edited since install",
    noRuntimeManifest: "runtime has no manifest; left in place:", noManifest: "no install manifest in this workspace; nothing to purge.",
    noHarness: "--harness auto found no harness (no CLI on PATH, no ~/.claude, ~/.codex or ~/.gemini, no such folder in the workspace). Pass --harness claude,codex,gemini explicitly.",
    autoPick: "auto:",
    needUninstall: "--purge needs --uninstall",
    shim: "shim:", shimNoBin: "--install needs an absolute AIPEX_BIN_DIR, or HOME set", shimForeign: "exists and is not an AIPEx shim; left untouched", shimWin: "not supported on Windows yet",
    pathOk: "PATH: ok", pathMissing: "PATH: missing; add this line to your shell profile yourself (AIPEx never edits it):", needInstallNotUninstall: "--install cannot be combined with --uninstall",
    guardNote: "The model guard turns on by itself after onboarding: once one account has a known billing, a subagent or harness launch without an explicit model is refused.",
  },
  pt: {
    claudeMissing: "CLI claude nao encontrada. Rode estes comandos voce mesmo:",
    wrote: "gravado", removed: "bloco removido de", unchanged: "sem mudanca", deleted: "apagado",
    noAipe: "Workspace do AIPe nao encontrado (sem .aipe/ aqui); so o plugin e os blocos de AGENTS.md/GEMINI.md sao tratados.",
    noGit: "nao e um repositorio git; gancho do pair guard ignorado.",
    alpha: "alfa: ainda nao testado numa instalacao real (docs/OWNER/ROTEIRO-HARNESSES.md).",
    dry: "[simulacao]", done: "Pronto.", donePending: "Pronto, mas o passo do plugin esta pendente: rode os comandos claude acima.", noWs: "pasta do workspace nao encontrada", nextMigrate: "Proximo passo: aipex migrate --workspace", unknownHarness: "harness desconhecido",
    cfg: "config criada", run: "executando", runtime: "runtime copiado para",
    hookOutside: "core.hooksPath aponta para fora deste repositorio ({dir}); nao foi tocado. Para ligar o pair guard, ponha voce mesmo esta linha no seu hook pre-commit:",
    hookForeign: "o hook pre-commit existente nao e um script shell; nao foi tocado.",
    unplugin: "Para remover o plugin do Claude Code rode:",
    badFlag: "opcao desconhecida", needValue: "a opcao precisa de um valor",
    kept: "mantido", keptWhy: "(dado do usuario; --uninstall --purge remove enquanto nao editado)", edited: "editado depois da instalacao",
    noRuntimeManifest: "runtime sem manifesto; deixado no lugar:", noManifest: "sem manifesto de instalacao neste workspace; nada a remover.",
    noHarness: "--harness auto nao achou nenhum harness (sem CLI no PATH, sem ~/.claude, ~/.codex ou ~/.gemini, sem essa pasta no workspace). Passe --harness claude,codex,gemini explicitamente.",
    autoPick: "auto:", needUninstall: "--purge exige --uninstall",
    shim: "atalho:", shimNoBin: "--install precisa de AIPEX_BIN_DIR absoluto ou de HOME definido", shimForeign: "existe e nao e um atalho do AIPEx; nao foi tocado", shimWin: "ainda nao suportado no Windows",
    pathOk: "PATH: ok", pathMissing: "PATH: faltando; ponha voce mesmo esta linha no seu perfil do shell (o AIPEx nunca o edita):", needInstallNotUninstall: "--install nao combina com --uninstall",
    guardNote: "A guarda de modelo liga sozinha depois do onboarding: quando uma conta tiver a cobranca conhecida, subagente ou abertura de assistente sem modelo explicito e recusado.",
  },
};

export function pickLang(arg, env = process.env) {
  if (arg === "en" || arg === "pt") return arg;
  const e = env.AIPEX_LANG || env.LANG || "";
  return /^pt/i.test(e) ? "pt" : "en";
}

const version = () => JSON.parse(fs.readFileSync(path.join(MOD_DIR, "package.json"), "utf8")).version;
const runtimeDir = (env = process.env) => runtimeDirOf(env, version());

export function renderFragment() {
  const tpl = fs.readFileSync(path.join(MOD_DIR, "templates", "AGENTS.fragment.md"), "utf8");
  return tpl.replaceAll("{{RUNTIME}}", runtimeDisplay(version()));
}

const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const posix = (p) => p.split(path.sep).join("/");
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const runtimeManifest = () => path.join(runtimeDir(), "manifest.json");

function listFiles(base, rel) {
  const p = path.join(base, rel);
  if (!fs.statSync(p).isDirectory()) return [posix(rel)];
  return fs.readdirSync(p).sort().flatMap((n) => listFiles(base, path.join(rel, n)));
}

/** Writes an `aipex/manifest/1` file unless only `installedAt` would change (second run: no mtime change). */
function writeManifest(file, body, roots) {
  const next = { schema: "aipex/manifest/1", version: version(), installedAt: new Date().toISOString(), ...body };
  const strip = (m) => JSON.stringify({ ...m, installedAt: null });
  const cur = readJson(file);
  if (cur && strip(cur) === strip(next)) return;
  atomicWriteJson(file, next, roots);
}

/** Records what the installer wrote, for the workspace manifest (021 §3.3). */
function touch(opts, file, kind, content) {
  if (opts.dry || opts.uninstall || !opts.touched) return;
  opts.touched.push({ path: posix(path.relative(opts.workspace, file)), kind, sha256: sha(content) });
}

/** Copies the scripts and method docs to a stable place, so hooks never point into the npx cache. */
export function installRuntime(opts, msg) {
  const dest = assertWritable(runtimeDir());
  if (opts.dry) return opts.log(`${msg.dry} ${msg.runtime} ${dest}`);
  const files = [];
  for (const rel of ["scripts", "method", "package.json"].flatMap((r) => listFiles(MOD_DIR, r))) {
    const buf = fs.readFileSync(path.join(MOD_DIR, rel));
    const to = path.join(dest, rel);
    let same = false;
    try { same = fs.readFileSync(to).equals(buf); } catch {}
    if (!same) writeGuarded(to, buf, [userDir()]);
    files.push({ path: rel, kind: "runtime", sha256: sha(buf) });
  }
  writeManifest(runtimeManifest(), { files }, [userDir()]);
  opts.log(`${msg.runtime} ${dest}`);
}

/** --uninstall: this version's runtime, by its manifest only. */
function removeRuntime(opts, msg) {
  const dest = runtimeDir();
  const m = readJson(runtimeManifest());
  if (!m || !Array.isArray(m.files)) {
    if (fs.existsSync(dest)) opts.log(`${msg.noRuntimeManifest} ${dest}`);
    return;
  }
  if (opts.dry) return opts.log(`${msg.dry} ${msg.deleted} ${dest}`);
  removeListed(dest, [...m.files.map((f) => f.path), "manifest.json"], dest);
  opts.log(`${msg.deleted} ${dest}`);
}

/** --purge: `created` manifest entries inside .aipex/ whose hash still matches, then the manifest, last. */
function purge(ws, opts, msg) {
  const mf = wsPath(ws, "manifest");
  const m = readJson(mf);
  if (!m || !Array.isArray(m.files)) return opts.log(msg.noManifest);
  const st = stateDir(ws);
  const protect = new Set([wsPath(ws, "journal"), mf]);
  const doomed = [];
  for (const e of m.files) {
    if (!e || e.kind !== "created" || typeof e.path !== "string" || path.isAbsolute(e.path)) continue;
    const f = path.resolve(ws, e.path);
    if (!inside(f, st) || f === st || protect.has(f) || path.basename(f) === "accounts.json") continue;
    let cur;
    try { assertWritable(f, { roots: [st] }); cur = fs.readFileSync(f); } catch { continue; }
    if (sha(cur) !== e.sha256) { opts.log(`${msg.kept} ${f}: ${msg.edited}`); continue; }
    doomed.push(f);
  }
  for (const f of [...doomed, mf]) opts.log(`${opts.dry ? msg.dry + " " : ""}${msg.deleted} ${f}`);
  if (opts.dry) return;
  removeListed(ws, doomed.map((f) => path.relative(ws, f)), st);
  removeListed(ws, [path.relative(ws, mf)], st);
}

export function uninstallState(ws, opts, msg) {
  const remainingPins = opts.dry
    ? peekRemainingPins(ws, version()).remainingPins
    : removeUninstallPin(ws, version()).remainingPins;
  if (remainingPins === 0) removeRuntime(opts, msg);
  if (!fs.existsSync(aipeDir(ws))) { if (opts.purge) opts.log(msg.noManifest); return; }
  if (opts.purge) return purge(ws, opts, msg);
  const cfg = wsPath(ws, "config");
  if (fs.existsSync(cfg)) opts.log(`${msg.kept} ${cfg} ${msg.keptWhy}`);
}

/** Layout step (015 §5): workspace.json, step 0 -> 1 for both trees, the .gitignore block, the manifest. */
export function applyLayout(ws, opts, msg) {
  const isWs = fs.existsSync(aipeDir(ws));
  if (isWs) {
    const wf = wsPath(ws, "workspace");
    if (!fs.existsSync(wf)) {
      const c = JSON.stringify({ schema: "aipex/workspace/1", id: crypto.randomUUID(), preset: null }, null, 2) + "\n";
      writeFile(wf, c, opts, msg);
      touch(opts, wf, "created", c);
    }
  }
  const code = migrateLayers({ ws: isWs ? ws : null, layers: isWs ? ["workspace", "user"] : ["user"],
    dry: opts.dry, lang: pickLang(opts.lang), log: opts.log });
  if (code) { opts.code = code; opts.log(`${msg.nextMigrate} ${ws}`); } // 038 R6: the layout step did not finish; say the command
  if (!isWs) return;
  const gi = wsPath(ws, "gitignore");
  const cur = fs.existsSync(gi) ? fs.readFileSync(gi, "utf8") : "";
  const body = IGNORED.join("\n");
  const next = upsertBlock(cur, SH_BEGIN, SH_END, body);
  if (next !== cur) writeFile(gi, next, opts, msg);
  touch(opts, gi, "block", body);
  if (opts.dry) return;
  const mf = wsPath(ws, "manifest");
  const prev = readJson(mf) || {};
  const files = new Map((Array.isArray(prev.files) ? prev.files : []).map((f) => [f.path, f]));
  for (const f of opts.touched) files.set(f.path, f);
  const harnesses = [...new Set([...(prev.harnesses || []), ...opts.harness])].sort();
  writeManifest(mf, { harnesses, files: [...files.values()].sort((a, b) => (a.path < b.path ? -1 : 1)) }, [ws]);
}

function writeFile(file, content, opts, msg) {
  assertWritable(file, { roots: [opts.workspace] });
  if (opts.dry) { opts.log(`${msg.dry} ${msg.wrote} ${file}`); return; }
  writeGuarded(file, content, [opts.workspace]);
  opts.log(`${msg.wrote} ${file}`);
}

export function applyMarkdown(file, opts, msg) {
  assertWritable(file, { roots: [opts.workspace] });
  const exists = fs.existsSync(file);
  const cur = exists ? fs.readFileSync(file, "utf8") : "";
  if (opts.uninstall) {
    if (!exists || !cur.includes(MD_BEGIN)) return;
    const next = stripBlock(cur, MD_BEGIN, MD_END);
    if (opts.dry) return opts.log(`${msg.dry} ${msg.removed} ${file}`);
    if (next.trim() === "") { removeGuarded(file, [opts.workspace]); return opts.log(`${msg.deleted} ${file}`); }
    writeGuarded(file, next, [opts.workspace]);
    return opts.log(`${msg.removed} ${file}`);
  }
  const next = upsertBlock(cur, MD_BEGIN, MD_END, renderFragment());
  touch(opts, file, "block", renderFragment());
  if (next === cur) return opts.log(`${msg.unchanged} ${file}`);
  writeFile(file, next, opts, msg);
}

const gitOut = (ws, args) => {
  const r = spawnSync("git", args, { cwd: ws, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
};

/**
 * Where the pre-commit hook lives. Returns {dir} when it is inside the repository,
 * {outside: dir} when core.hooksPath comes from global/system config or points elsewhere, or null (no git).
 */
export function hooksDir(ws) {
  const top = gitOut(ws, ["rev-parse", "--show-toplevel"]);
  if (top === null) return null;
  const common = path.resolve(ws, gitOut(ws, ["rev-parse", "--git-common-dir"]) || ".git");
  // The repository and its git dir are the only roots a hook write may touch.
  const roots = [path.resolve(top), common];
  const ok = (p) => roots.some((r) => inside(p, r));
  const local = gitOut(ws, ["config", "--local", "--get", "core.hooksPath"]);
  const any = gitOut(ws, ["config", "--get", "core.hooksPath"]);
  const configured = local ?? any;
  if (configured) {
    const resolved = path.resolve(top, configured.replace(/^~(?=$|\/)/, process.env.HOME || "~"));
    if (local === null || !ok(resolved)) return { outside: resolved };
    // husky v9: hooksPath is .husky/_, and the editable hooks sit in .husky/
    if (path.basename(resolved) === "_" && path.basename(path.dirname(resolved)) === ".husky") return { dir: path.dirname(resolved), roots };
    return { dir: resolved, roots };
  }
  return { dir: path.resolve(ws, gitOut(ws, ["rev-parse", "--git-path", "hooks"])), roots };
}

const GUARD_LINE = () =>
  `node "${runtimeShell(version())}/scripts/pair-guard.mjs" || exit $?`;
const GUARD_BODY = () =>
  `g="${runtimeShell(version())}/scripts/pair-guard.mjs"\n` +
  `if [ -f "$g" ]; then node "$g" || exit $?; else echo "aipex: guard not found, skipped" >&2; fi`;

export function applyGitHook(ws, opts, msg) {
  const h = hooksDir(ws);
  if (!h) return opts.log(msg.noGit);
  if (h.outside) {
    if (!opts.uninstall) {
      if (!opts.dry) recordGuardPin(version());
      opts.log(`${msg.hookOutside.replace("{dir}", h.outside)}\n  ${GUARD_LINE()}`);
    }
    return;
  }
  const file = assertWritable(path.join(h.dir, "pre-commit"), { roots: h.roots });
  const exists = fs.existsSync(file);
  const cur = exists ? fs.readFileSync(file, "utf8") : "";
  if (opts.uninstall) {
    if (!exists || !cur.includes(SH_BEGIN)) return;
    const next = stripBlock(cur, SH_BEGIN, SH_END);
    const onlyShebang = next.replace(/^#!.*\n?/, "").trim() === "";
    if (opts.dry) return opts.log(`${msg.dry} ${msg.removed} ${file}`);
    if (onlyShebang) removeGuarded(file, h.roots); else writeGuarded(file, next, h.roots);
    return opts.log(`${msg.removed} ${file}`);
  }
  const shebang = /^#!(.*)\n/.exec(cur);
  if (shebang && !/\b(sh|bash|zsh|dash)\b/.test(shebang[1])) return opts.log(`${msg.hookForeign} ${file}`);
  const base = exists ? cur : "#!/bin/sh\n";
  // a top-level exit/exec would make anything appended after it dead code: insert before it
  const next = upsertBlock(base, SH_BEGIN, SH_END, GUARD_BODY(), /^(exit|exec)\b/m);
  touch(opts, file, "block", GUARD_BODY());
  if (next === cur) return opts.log(`${msg.unchanged} ${file}`);
  if (opts.dry) return opts.log(`${msg.dry} ${msg.wrote} ${file}`);
  writeGuarded(file, next, h.roots, { mode: 0o755 });
  opts.log(`${msg.wrote} ${file}`);
}

export function applyConfig(ws, opts, msg) {
  if (opts.uninstall) return;
  if (!fs.existsSync(aipeDir(ws))) return; // never turn a plain folder into a workspace
  const file = wsPath(ws, "config");
  if (fs.existsSync(file)) return;
  const cfg = {
    _comment: "AIPEx workspace config. Edit `pairs`; keys starting with _ are ignored.",
    pairs: [["CLAUDE.md", "AGENTS.md"]],
  };
  const c = JSON.stringify(cfg, null, 2) + "\n";
  writeFile(file, c, opts, msg);
  touch(opts, file, "created", c);
}

export function applyClaude(opts, msg) {
  const scope = opts.scope || "user";
  const cmds = opts.uninstall
    ? [["plugin", "uninstall", PLUGIN, "--scope", scope]]
    : [["plugin", "marketplace", "add", MARKET], ["plugin", "install", PLUGIN, "--scope", scope]];
  const shell = process.platform === "win32";
  const have = !opts.dry && spawnSync("claude", ["--version"], { encoding: "utf8", shell }).status === 0;
  if (opts.uninstall || !have) {
    opts.log(opts.dry ? `${msg.dry} ${msg.run}:` : opts.uninstall ? msg.unplugin : msg.claudeMissing);
    for (const c of cmds) opts.log("  claude " + c.join(" "));
    if (!opts.uninstall) { opts.log(msg.guardNote); if (!opts.dry) opts.pending = true; }
    return;
  }
  for (const c of cmds) {
    opts.log(`${msg.run}: claude ${c.join(" ")}`);
    spawnSync("claude", c, { stdio: "inherit", shell, cwd: opts.workspace });
  }
  opts.log(msg.guardNote);
}

// 020 §8: one installer per `install.kind` of the adapter table (scripts/lib/harness-adapters.mjs).
const INSTALLERS = {
  plugin: (_install, _ws, opts, msg) => applyClaude(opts, msg),
  markdown: (install, ws, opts, msg) => applyMarkdown(path.join(ws, install.file), opts, msg),
};

/** Spec 008 §2: harnesses with a local marker (CLI file on PATH, folder in home or workspace). Reads only the filesystem. */
export function detectHarnesses(ws, env = process.env) {
  const home = env.HOME || env.USERPROFILE || "";
  const exts = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  const onPath = (bin) => (env.PATH || "").split(path.delimiter).filter(Boolean)
    .map((d) => exts.map((x) => path.join(d, bin + x)).find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } }));
  const isDir = (d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };
  const found = [];
  for (const [h, { detect: d }] of Object.entries(ADAPTERS)) {
    const hit = onPath(d.bin).find(Boolean);
    const why = hit ? `PATH ${d.bin}` : home && isDir(path.join(home, d.dir)) ? `~/${d.dir}` : isDir(path.join(ws, d.dir)) ? `workspace ${d.dir}` : null;
    if (why) found.push({ harness: h, why });
  }
  return found;
}

const SHIM_MARK = "# aipex-shim";
const shq = (p) => `'${p.replace(/'/g, `'\\''`)}'`;
const realOr = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

/** Bin dir for the shim: $AIPEX_BIN_DIR (absolute only) or $HOME/.local/bin; null when neither is usable. */
function shimBin(env) {
  if (env.AIPEX_BIN_DIR) return path.isAbsolute(env.AIPEX_BIN_DIR) ? path.resolve(env.AIPEX_BIN_DIR) : null;
  return env.HOME ? path.join(path.resolve(env.HOME), ".local", "bin") : null;
}

/** Spec 008 §2 shim: `<bin>/aipex` for --install, removed by --uninstall. Never touches a shell profile; never throws on fs errors. */
export function applyShim(opts, msg, env = process.env) {
  if (process.platform === "win32") return opts.uninstall ? undefined : opts.log(`${msg.shim} ${msg.shimWin}`);
  const bin = shimBin(env);
  if (!bin) return; // parseArgs already rejected --install without a usable bin dir; --uninstall just has no shim to find
  const file = path.join(bin, "aipex");
  try {
    let st = null;
    try { st = fs.lstatSync(file); } catch { /* absent */ }
    const text = st && st.isFile() ? fs.readFileSync(file, "utf8") : "";
    const ours = text.startsWith(`#!/bin/sh\n${SHIM_MARK}\nf='`);
    if (opts.uninstall) {
      if (!ours) return;
      if (opts.dry) return opts.log(`${msg.dry} ${msg.shim} ${msg.deleted} ${file}`);
      removeGuarded(file, [path.dirname(file)]);
      return opts.log(`${msg.shim} ${msg.deleted} ${file}`);
    }
    if (st && !ours) return opts.log(`${msg.shim} ${file} ${msg.shimForeign}`);
    const target = realOr(fileURLToPath(import.meta.url));
    const body = `#!/bin/sh\n${SHIM_MARK}\nf=${shq(target)}\n` +
      `[ -f "$f" ] || { echo "aipex: $f not found; run the installer again" >&2; exit 127; }\nexec node "$f" "$@"\n`;
    const exec = ours && (st.mode & 0o111) === 0o111;
    if (ours && text === body && exec) opts.log(`${msg.shim} ${msg.unchanged} ${file}`);
    else if (opts.dry) opts.log(`${msg.dry} ${msg.shim} ${msg.wrote} ${file}`);
    else {
      writeGuarded(file, body, [path.dirname(file)], { mode: 0o755 });
      opts.log(`${msg.shim} ${msg.wrote} ${file}`);
    }
    const dir = realOr(path.dirname(file));
    const onPath = (env.PATH || "").split(path.delimiter).some((d) => d && path.isAbsolute(d) && realOr(d) === dir);
    if (onPath) return opts.log(msg.pathOk);
    const rel = env.HOME ? path.relative(path.resolve(env.HOME), path.dirname(file)) : "..";
    const shown = rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? `$HOME/${rel}` : path.dirname(file);
    opts.log(`${msg.pathMissing}\n  export PATH="${shown.replace(/[\\"`]/g, "\\$&").replace(/\$(?!HOME\/)/g, "\\$")}:$PATH"`);
  } catch (e) {
    opts.log(`${msg.shim} ${file} ${e.code || e.message}`);
  }
}

export function parseArgs(argv, msg = T.en) {
  const o = { harness: ["claude"], dry: false, uninstall: false, workspace: process.cwd(), lang: undefined, scope: "user" };
  const val = (i, a) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new UsageError(`${msg.needValue}: ${a}`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") o.dry = true;
    else if (a === "--uninstall") o.uninstall = true;
    else if (a === "--purge") o.purge = true;
    else if (a === "--install") o.install = true;
    else if (a === "--workspace") {
      o.workspace = path.resolve(val(i, a)), i++;
      if (!fs.existsSync(o.workspace)) throw new UsageError(`${msg.noWs}: ${o.workspace}`);
    }
    else if (a === "--harness") o.harness = val(i, a).split(",").map((s) => s.trim()).filter(Boolean), i++;
    else if (a === "--lang") o.lang = val(i, a), i++;
    else if (a === "--scope") o.scope = val(i, a), i++;
    else throw new UsageError(`${msg.badFlag}: ${a}`);
  }
  if (o.purge && !o.uninstall) throw new UsageError(msg.needUninstall);
  if (o.install && o.uninstall) throw new UsageError(msg.needInstallNotUninstall);
  if (o.install && process.platform !== "win32" && !shimBin(process.env)) throw new UsageError(msg.shimNoBin);
  return o;
}


export const COMMANDS = {
  install: "(no command) install or update AIPEx here: --workspace <dir> --harness claude,codex,gemini|auto --dry-run --uninstall [--purge] --install (also puts an aipex shim on PATH)",
  init: "first-run setup: accounts, limits, router (needs a person at a terminal)",
  status: "where am I: role, config, limits, router, cortex; ends with the next step",
  doctor: "check the setup; --budget, --json",
  config: "show or change effective configuration (config show --effective; set, unset, profile, undo...)",
  limits: "plan limits per account",
  account: "add an account (account add)",
  route: "pick a harness and model for a task (route --kind <k>)",
  adjust: "project adjustments: add, list, show, edit, pause, remove, approve",
  report: "draft a problem report: draft, list, show, send (nothing is sent without your yes)",
  role: "role assert: verify a session role read-back",
  "release-check": "release gates report (scripts, not published anywhere)",
  migrate: "migrate the state layout (--dry-run first)",
  pause: "pause AIPEx rules (resume undoes it)",
  catalog: "model catalog", spend: "spend ledger", value: "net value ledger", learn: "learned floors", cortex: "heavy-reasoning worker",
  handoff: "leadership handoff", hints: "Agentistics hints on|off", agentistics: "Agentistics adapter", runtime: "runtime gc",
  ...Object.fromEntries(MANAGE.map((c) => [c, `configuration: \`aipex ${c}\` (see config)`])),
  "sync-upstream": "proposed upstream policy files", package: "build marketplace packages: gemini|cursor|copilot|all",
};
const lev = (a, b) => { const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; };
export const helpText = () => ["usage: aipex [--lang en|pt] <command> [options]", "", ...Object.entries(COMMANDS).map(([k, v]) => `  ${k.padEnd(14)} ${v}`), "", "Run `aipex <command>` alone for that command's usage. Flag --lang may come before or after the command. --workspace <dir> is accepted only by adjust, config, migrate, status and sync-upstream; the other commands read the AIPEX_WORKSPACE environment variable or search up from the current folder.", "", "No `aipex` on your PATH? Run it as:  node \"" + path.join(MOD_DIR, "install.mjs") + "\" <command>", "or add to your shell profile:       alias aipex='node \"" + path.join(MOD_DIR, "install.mjs") + "\"'"].join("\n");
/** 037 R4: `--lang pt status` works like `status --lang pt`. */
export function hoistGlobals(argv) {
  let i = 0;
  while (["--lang", "--workspace"].includes(argv[i]) && argv[i + 1] !== undefined) i += 2;
  // 041 R9: the flags go after the whole command path, so `--lang pt adjust list` is `adjust list --lang pt`.
  return i && argv[i] && Object.hasOwn(COMMANDS, argv[i]) ? [...argv.slice(i), ...argv.slice(0, i)] : argv;
}

export function run(argv, log = console.log) {
  if (argv[0] === "--help" || argv[0] === "-h" || argv[0] === "help") { log(helpText()); return 0; }
  argv = hoistGlobals(argv);
  // QA-UX-r2 N4: the check and the parsers must read the same value, so a repeated --workspace is refused
  if (Object.hasOwn(COMMANDS, argv[0]) && argv.filter((x) => x === "--workspace").length > 1) throw new UsageError("--workspace given more than once: give it once");
  const wi = argv.indexOf("--workspace"); // 038 R7: a --workspace folder that does not exist is a usage error for every command
  if (wi >= 0 && argv[wi + 1] !== undefined && Object.hasOwn(COMMANDS, argv[0]) && !fs.existsSync(path.resolve(argv[wi + 1])))
    throw new UsageError(`${T[pickLang(argv.includes("--lang") ? argv[argv.indexOf("--lang") + 1] : undefined)].noWs}: ${path.resolve(argv[wi + 1])}`);
  if (argv[0] === "release-check") return releaseCheckCli(argv.slice(1), { log });
  if (argv[0] === "role" && argv[1] !== "assert") { console.error("usage: aipex role assert --want leader|manager|worker [--json] < readback.json"); return 2; }
  if (argv[0] === "migrate") return migrateCli(argv.slice(1), { log });
  if (argv[0] === "config") return configCli(argv.slice(1), { log });
  if (MANAGE.includes(argv[0])) return manageCli(argv, { log });
  if (argv[0] === "limits") return limitsCli(argv.slice(1), { log });
  if (argv[0] === "doctor") return doctorCli(argv.slice(1), { log });
  if (argv[0] === "runtime") {
    if (argv[1] === "gc") return runtimeGcCli(argv.slice(2), { log });
    if (argv.includes("--json")) log(JSON.stringify({ ok: false, command: "runtime", schemaVersion: 1, data: null, warnings: [], errors: [{ id: "USAGE", message_en: "usage: aipex runtime gc [options]", message_pt: "uso: aipex runtime gc [opções]" }], needsApproval: null }, null, 2));
    else console.error("usage: aipex runtime gc [options]");
    return 2;
  }
  if (argv[0] === "role" && argv[1] === "assert") return roleAssertCli(argv.slice(2), { log });
  if (argv[0] === "report") return reportCli(argv.slice(1), { log });
  if (argv[0] === "hints") return hintsCli(argv.slice(1), { log });
  if (argv[0] === "agentistics") return agentisticsCli(argv.slice(1), { log });
  if (argv[0] === "handoff") return handoffCli(argv.slice(1), { log });
  if (argv[0] === "route") return routeCli(argv.slice(1), { log });
  if (argv[0] === "catalog") return catalogCli(argv.slice(1), { log });
  if (argv[0] === "init") return initCli(argv.slice(1), { log });
  if (argv[0] === "account") return accountCli(argv.slice(1), { log });
  if (argv[0] === "pause" || argv[0] === "resume") return pauseCli(argv, { log });
  if (argv[0] === "adjust") return adjustCli(argv.slice(1), { log });
  if (argv[0] === "cortex") return cortexCli(argv.slice(1), { log });
  if (argv[0] === "status") return statusCli(argv.slice(1), { log });
  if (argv[0] === "spend") return spendCli(argv.slice(1), { log });
  if (argv[0] === "sync-upstream") return syncUpstreamCli(argv.slice(1), { log });
  if (argv[0] === "package") return packageCli(argv, { log, err: (s) => console.error(s) });
  if (argv[0] === "value") return valueCli(argv.slice(1), { log });
  if (argv[0] === "learn") return learnCli(argv.slice(1), { log });
  if (argv[0] && !argv[0].startsWith("-")) {
    if (argv[0] === "install") throw new UsageError("unknown command: install. Installing is the default: run `aipex` with no command (aipex --workspace <dir> --harness claude).");
    const near = Object.keys(COMMANDS).filter((c) => c !== "install" && (lev(c, argv[0]) <= 2 || c.startsWith(argv[0])));
    throw new UsageError(`unknown command: ${argv[0]}.${near.length ? ` Did you mean: ${near.join(", ")}?` : ""} Run \`aipex --help\` for the list.`);
  }
  const msg = T[pickLang(argv.includes("--lang") ? argv[argv.indexOf("--lang") + 1] : undefined)];
  const o = parseArgs(argv, msg);
  const opts = { ...o, log, touched: [], code: 0 };
  const ws = o.workspace;
  if (o.harness.includes("auto")) {
    const found = detectHarnesses(ws);
    if (!found.length && o.harness.every((h) => h === "auto")) throw new UsageError(msg.noHarness);
    for (const f of found) log(`${msg.autoPick} ${f.harness} (${f.why})`);
    o.harness = opts.harness = [...new Set(o.harness.flatMap((h) => (h === "auto" ? found.map((f) => f.harness) : [h])))];
  }
  if (!fs.existsSync(aipeDir(ws))) log(msg.noAipe);
  for (const h of o.harness) {
    const a = Object.hasOwn(ADAPTERS, h) ? ADAPTERS[h] : null;
    if (a) INSTALLERS[a.install.kind](a.install, ws, opts, msg);
    else log(`${msg.unknownHarness}: ${h}`);
    if (ALPHA_HARNESSES.includes(h)) log(`${h}: ${msg.alpha}`);
  }
  if (fs.existsSync(ws)) {
    if (!o.uninstall) {
      installRuntime(opts, msg);
      if (!o.dry) recordInstallPin(ws, version());
    }
    applyGitHook(ws, opts, msg);
    applyConfig(ws, opts, msg);
    if (o.uninstall) uninstallState(ws, opts, msg);
    else applyLayout(ws, opts, msg);
  }
  if (o.install || o.uninstall) applyShim(opts, msg);
  log(opts.pending ? msg.donePending : msg.done);
  return opts.code;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  try {
    process.exitCode = run(process.argv.slice(2)) || 0;
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    console.error(`aipex: ${e.message}`);
    process.exit(2);
  }
}
