#!/usr/bin/env node
// AIPEx installer. Node >= 18, no dependencies.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { aipeDir, wsPath, runtimeDir as runtimeDirOf, runtimeDisplay, runtimeShell, assertWritable } from "./scripts/lib/paths.mjs";

const MOD_DIR = path.dirname(fileURLToPath(import.meta.url));
export const MD_BEGIN = "<!-- aipex:begin -->";
export const MD_END = "<!-- aipex:end -->";
export const SH_BEGIN = "# aipex:begin";
export const SH_END = "# aipex:end";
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
    dry: "[dry-run]", done: "Done.", unknownHarness: "unknown harness",
    cfg: "created config", run: "running", runtime: "copied runtime to",
    hookOutside: "core.hooksPath points outside this repository ({dir}); left untouched. To enable the pair guard, add this line to your pre-commit hook yourself:",
    hookForeign: "the existing pre-commit hook is not a shell script; left untouched.",
    unplugin: "To remove the Claude Code plugin run:",
    badFlag: "unknown option", needValue: "option needs a value",
  },
  pt: {
    claudeMissing: "CLI claude nao encontrada. Rode estes comandos voce mesmo:",
    wrote: "gravado", removed: "bloco removido de", unchanged: "sem mudanca", deleted: "apagado",
    noAipe: "Workspace do AIPe nao encontrado (sem .aipe/ aqui); so o plugin e os blocos de AGENTS.md/GEMINI.md sao tratados.",
    noGit: "nao e um repositorio git; gancho do pair guard ignorado.",
    dry: "[simulacao]", done: "Pronto.", unknownHarness: "harness desconhecido",
    cfg: "config criada", run: "executando", runtime: "runtime copiado para",
    hookOutside: "core.hooksPath aponta para fora deste repositorio ({dir}); nao foi tocado. Para ligar o pair guard, ponha voce mesmo esta linha no seu hook pre-commit:",
    hookForeign: "o hook pre-commit existente nao e um script shell; nao foi tocado.",
    unplugin: "Para remover o plugin do Claude Code rode:",
    badFlag: "opcao desconhecida", needValue: "a opcao precisa de um valor",
  },
};

export function pickLang(arg, env = process.env) {
  if (arg === "en" || arg === "pt") return arg;
  const e = env.AIPEX_LANG || env.LANG || "";
  return /^pt/i.test(e) ? "pt" : "en";
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function stripBlock(text, begin, end) {
  const re = new RegExp(`\\n*${esc(begin)}[\\s\\S]*?${esc(end)}\\n?`);
  const m = re.exec(text);
  if (!m) return text;
  const before = text.slice(0, m.index).replace(/\n+$/, "");
  const after = text.slice(m.index + m[0].length).replace(/^\n+/, "");
  return (before ? before + "\n" : "") + after;
}

/** Replaces an existing block, or inserts it: before `beforeRe`'s first match when given, else at the end. */
export function upsertBlock(text, begin, end, body, beforeRe = null) {
  const block = `${begin}\n${body.replace(/\n+$/, "")}\n${end}\n`;
  const re = new RegExp(`${esc(begin)}[\\s\\S]*?${esc(end)}\\n?`);
  if (re.test(text)) return text.replace(re, () => block);
  const at = beforeRe ? text.search(beforeRe) : -1;
  if (at >= 0) return text.slice(0, at) + block + text.slice(at);
  const sep = text === "" ? "" : text.endsWith("\n") ? "\n" : "\n\n";
  return text + sep + block;
}

const version = () => JSON.parse(fs.readFileSync(path.join(MOD_DIR, "package.json"), "utf8")).version;
const runtimeDir = (env = process.env) => runtimeDirOf(env, version());

export function renderFragment() {
  const tpl = fs.readFileSync(path.join(MOD_DIR, "templates", "AGENTS.fragment.md"), "utf8");
  return tpl.replaceAll("{{RUNTIME}}", runtimeDisplay(version()));
}

/** Copies the scripts and method docs to a stable place, so hooks never point into the npx cache. */
export function installRuntime(opts, msg) {
  const dest = assertWritable(runtimeDir());
  if (opts.dry) return opts.log(`${msg.dry} ${msg.runtime} ${dest}`);
  fs.mkdirSync(dest, { recursive: true });
  for (const d of ["scripts", "method"]) fs.cpSync(path.join(MOD_DIR, d), path.join(dest, d), { recursive: true });
  fs.copyFileSync(path.join(MOD_DIR, "package.json"), path.join(dest, "package.json"));
  opts.log(`${msg.runtime} ${dest}`);
}

function writeFile(file, content, opts, msg) {
  assertWritable(file);
  if (opts.dry) { opts.log(`${msg.dry} ${msg.wrote} ${file}`); return; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  opts.log(`${msg.wrote} ${file}`);
}

export function applyMarkdown(file, opts, msg) {
  assertWritable(file);
  const exists = fs.existsSync(file);
  const cur = exists ? fs.readFileSync(file, "utf8") : "";
  if (opts.uninstall) {
    if (!exists || !cur.includes(MD_BEGIN)) return;
    const next = stripBlock(cur, MD_BEGIN, MD_END);
    if (opts.dry) return opts.log(`${msg.dry} ${msg.removed} ${file}`);
    if (next.trim() === "") { fs.rmSync(file); return opts.log(`${msg.deleted} ${file}`); }
    fs.writeFileSync(file, next);
    return opts.log(`${msg.removed} ${file}`);
  }
  const next = upsertBlock(cur, MD_BEGIN, MD_END, renderFragment());
  if (next === cur) return opts.log(`${msg.unchanged} ${file}`);
  writeFile(file, next, opts, msg);
}

const inside = (child, parent) => {
  const r = path.relative(parent, child);
  return r === "" || (!r.startsWith("..") && !path.isAbsolute(r));
};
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
  const ok = (p) => inside(p, path.resolve(top)) || inside(p, common);
  const local = gitOut(ws, ["config", "--local", "--get", "core.hooksPath"]);
  const any = gitOut(ws, ["config", "--get", "core.hooksPath"]);
  const configured = local ?? any;
  if (configured) {
    const resolved = path.resolve(top, configured.replace(/^~(?=$|\/)/, process.env.HOME || "~"));
    if (local === null || !ok(resolved)) return { outside: resolved };
    // husky v9: hooksPath is .husky/_, and the editable hooks sit in .husky/
    if (path.basename(resolved) === "_" && path.basename(path.dirname(resolved)) === ".husky") return { dir: path.dirname(resolved) };
    return { dir: resolved };
  }
  return { dir: path.resolve(ws, gitOut(ws, ["rev-parse", "--git-path", "hooks"])) };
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
    if (!opts.uninstall) opts.log(`${msg.hookOutside.replace("{dir}", h.outside)}\n  ${GUARD_LINE()}`);
    return;
  }
  const file = assertWritable(path.join(h.dir, "pre-commit"));
  const exists = fs.existsSync(file);
  const cur = exists ? fs.readFileSync(file, "utf8") : "";
  if (opts.uninstall) {
    if (!exists || !cur.includes(SH_BEGIN)) return;
    const next = stripBlock(cur, SH_BEGIN, SH_END);
    const onlyShebang = next.replace(/^#!.*\n?/, "").trim() === "";
    if (opts.dry) return opts.log(`${msg.dry} ${msg.removed} ${file}`);
    if (onlyShebang) fs.rmSync(file); else fs.writeFileSync(file, next);
    return opts.log(`${msg.removed} ${file}`);
  }
  const shebang = /^#!(.*)\n/.exec(cur);
  if (shebang && !/\b(sh|bash|zsh|dash)\b/.test(shebang[1])) return opts.log(`${msg.hookForeign} ${file}`);
  const base = exists ? cur : "#!/bin/sh\n";
  // a top-level exit/exec would make anything appended after it dead code: insert before it
  const next = upsertBlock(base, SH_BEGIN, SH_END, GUARD_BODY(), /^(exit|exec)\b/m);
  if (next === cur) return opts.log(`${msg.unchanged} ${file}`);
  if (opts.dry) return opts.log(`${msg.dry} ${msg.wrote} ${file}`);
  fs.mkdirSync(h.dir, { recursive: true });
  fs.writeFileSync(file, next);
  try { fs.chmodSync(file, 0o755); } catch {}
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
  writeFile(file, JSON.stringify(cfg, null, 2) + "\n", opts, msg);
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
    return;
  }
  for (const c of cmds) {
    opts.log(`${msg.run}: claude ${c.join(" ")}`);
    spawnSync("claude", c, { stdio: "inherit", shell, cwd: opts.workspace });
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
    else if (a === "--workspace") o.workspace = path.resolve(val(i, a)), i++;
    else if (a === "--harness") o.harness = val(i, a).split(",").map((s) => s.trim()).filter(Boolean), i++;
    else if (a === "--lang") o.lang = val(i, a), i++;
    else if (a === "--scope") o.scope = val(i, a), i++;
    else throw new UsageError(`${msg.badFlag}: ${a}`);
  }
  return o;
}

export function run(argv, log = console.log) {
  const msg = T[pickLang(argv.includes("--lang") ? argv[argv.indexOf("--lang") + 1] : undefined)];
  const o = parseArgs(argv, msg);
  const opts = { ...o, log };
  const ws = o.workspace;
  if (!fs.existsSync(aipeDir(ws))) log(msg.noAipe);
  for (const h of o.harness) {
    if (h === "claude") applyClaude(opts, msg);
    else if (h === "codex") applyMarkdown(path.join(ws, "AGENTS.md"), opts, msg);
    else if (h === "gemini") applyMarkdown(path.join(ws, "GEMINI.md"), opts, msg);
    else log(`${msg.unknownHarness}: ${h}`);
  }
  if (fs.existsSync(ws)) {
    if (!o.uninstall) installRuntime(opts, msg);
    applyGitHook(ws, opts, msg);
    applyConfig(ws, opts, msg);
  }
  log(msg.done);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  try {
    run(process.argv.slice(2));
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    console.error(`aipex: ${e.message}`);
    process.exit(2);
  }
}
