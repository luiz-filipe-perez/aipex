#!/usr/bin/env node
// aipe-mod installer. Node >= 18, no dependencies.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const MOD_DIR = path.dirname(fileURLToPath(import.meta.url));
export const MD_BEGIN = "<!-- aipe-mod:begin -->";
export const MD_END = "<!-- aipe-mod:end -->";
export const SH_BEGIN = "# aipe-mod:begin";
export const SH_END = "# aipe-mod:end";
const MARKET = "luiz-filipe-perez/aipe-mod";
const MARKET_NAME = "aipe-mod-marketplace";

const T = {
  en: {
    claudeMissing: "claude CLI not found. Run these commands yourself:",
    wrote: "wrote", removed: "removed block from", unchanged: "unchanged",
    noAipe: "AIPe workspace not found (no .aipe/ here); installing anyway.",
    noGit: "not a git repository; pair guard hook skipped.",
    dry: "[dry-run]", done: "Done.", unknownHarness: "unknown harness",
    cfg: "created config", run: "running",
  },
  pt: {
    claudeMissing: "CLI claude nao encontrada. Rode estes comandos voce mesmo:",
    wrote: "gravado", removed: "bloco removido de", unchanged: "sem mudanca",
    noAipe: "Workspace do AIPe nao encontrado (sem .aipe/ aqui); instalando mesmo assim.",
    noGit: "nao e um repositorio git; gancho do pair guard ignorado.",
    dry: "[simulacao]", done: "Pronto.", unknownHarness: "harness desconhecido",
    cfg: "config criada", run: "executando",
  },
};

export function pickLang(arg, env = process.env) {
  if (arg === "en" || arg === "pt") return arg;
  const e = env.AIPE_MOD_LANG || env.LANG || "";
  return /^pt/i.test(e) ? "pt" : "en";
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function stripBlock(text, begin, end) {
  const re = new RegExp(`\\n?${esc(begin)}[\\s\\S]*?${esc(end)}\\n?`, "g");
  return text.replace(re, "\n").replace(/^\n+/, "").replace(/\n{3,}/g, "\n\n");
}

export function upsertBlock(text, begin, end, body) {
  const block = `${begin}\n${body.replace(/\n+$/, "")}\n${end}\n`;
  const re = new RegExp(`${esc(begin)}[\\s\\S]*?${esc(end)}\\n?`);
  if (re.test(text)) return text.replace(re, () => block);
  const sep = text === "" ? "" : text.endsWith("\n") ? "\n" : "\n\n";
  return text + sep + block;
}

export function renderFragment(modDir = MOD_DIR) {
  const tpl = fs.readFileSync(path.join(MOD_DIR, "templates", "AGENTS.fragment.md"), "utf8");
  return tpl.replaceAll("{{MOD_DIR}}", modDir.replaceAll("\\", "/"));
}

function writeFile(file, content, opts, msg) {
  if (opts.dry) { opts.log(`${msg.dry} ${msg.wrote} ${file}`); return; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  opts.log(`${msg.wrote} ${file}`);
}

export function applyMarkdown(file, opts, msg) {
  const exists = fs.existsSync(file);
  const cur = exists ? fs.readFileSync(file, "utf8") : "";
  if (opts.uninstall) {
    if (!exists || !cur.includes(MD_BEGIN)) return;
    const next = stripBlock(cur, MD_BEGIN, MD_END);
    if (opts.dry) return opts.log(`${msg.dry} ${msg.removed} ${file}`);
    fs.writeFileSync(file, next);
    return opts.log(`${msg.removed} ${file}`);
  }
  const next = upsertBlock(cur, MD_BEGIN, MD_END, renderFragment(opts.modDir));
  if (next === cur) return opts.log(`${msg.unchanged} ${file}`);
  writeFile(file, next, opts, msg);
}

function hooksDir(ws) {
  const r = spawnSync("git", ["rev-parse", "--git-path", "hooks"], { cwd: ws, encoding: "utf8" });
  if (r.status !== 0) return null;
  return path.resolve(ws, r.stdout.trim());
}

export function applyGitHook(ws, opts, msg) {
  const dir = hooksDir(ws);
  if (!dir) return opts.log(msg.noGit);
  const file = path.join(dir, "pre-commit");
  const exists = fs.existsSync(file);
  const cur = exists ? fs.readFileSync(file, "utf8") : "";
  if (opts.uninstall) {
    if (!exists || !cur.includes(SH_BEGIN)) return;
    let next = stripBlock(cur, SH_BEGIN, SH_END);
    const onlyShebang = next.replace(/^#!.*\n?/, "").trim() === "";
    if (opts.dry) return opts.log(`${msg.dry} ${msg.removed} ${file}`);
    if (onlyShebang) fs.rmSync(file); else fs.writeFileSync(file, next);
    return opts.log(`${msg.removed} ${file}`);
  }
  const guard = path.join(opts.modDir, "scripts", "pair-guard.mjs").replaceAll("\\", "/");
  const body = `node "${guard}" || exit $?`;
  const base = exists ? cur : "#!/bin/sh\n";
  const next = upsertBlock(base, SH_BEGIN, SH_END, body);
  if (next === cur) return opts.log(`${msg.unchanged} ${file}`);
  if (opts.dry) return opts.log(`${msg.dry} ${msg.wrote} ${file}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, next);
  try { fs.chmodSync(file, 0o755); } catch {}
  opts.log(`${msg.wrote} ${file}`);
}

export function applyConfig(ws, opts, msg) {
  if (opts.uninstall) return;
  const file = path.join(ws, ".aipe", "mod", "config.json");
  if (fs.existsSync(file)) return;
  const cfg = {
    _comment: "aipe-mod workspace config. Example values only; edit and remove keys starting with _.",
    lang: "en",
    _example_models: { worker: "your-provider/your-model-id", reviewer: "another-model-id" },
  };
  writeFile(file, JSON.stringify(cfg, null, 2) + "\n", opts, msg);
}

export function applyClaude(opts, msg) {
  if (opts.uninstall) return;
  const scope = opts.scope || "user";
  const cmds = [
    ["plugin", "marketplace", "add", MARKET],
    ["plugin", "install", `aipe-mod@${MARKET_NAME}`, "--scope", scope],
  ];
  const have = !opts.dry && spawnSync("claude", ["--version"], { encoding: "utf8", shell: process.platform === "win32" }).status === 0;
  if (!have) {
    opts.log(opts.dry ? `${msg.dry} ${msg.run}:` : msg.claudeMissing);
    for (const c of cmds) opts.log("  claude " + c.join(" "));
    return;
  }
  for (const c of cmds) {
    opts.log(`${msg.run}: claude ${c.join(" ")}`);
    spawnSync("claude", c, { stdio: "inherit", shell: process.platform === "win32" });
  }
}

export function parseArgs(argv) {
  const o = { harness: ["claude"], dry: false, uninstall: false, workspace: process.cwd(), lang: undefined, scope: "user" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") o.dry = true;
    else if (a === "--uninstall") o.uninstall = true;
    else if (a === "--workspace") o.workspace = path.resolve(argv[++i]);
    else if (a === "--harness") o.harness = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--lang") o.lang = argv[++i];
    else if (a === "--scope") o.scope = argv[++i];
  }
  return o;
}

export function run(argv, log = console.log) {
  const o = parseArgs(argv);
  const msg = T[pickLang(o.lang)];
  const opts = { ...o, log, modDir: MOD_DIR };
  const ws = o.workspace;
  if (!fs.existsSync(path.join(ws, ".aipe"))) log(msg.noAipe);
  for (const h of o.harness) {
    if (h === "claude") applyClaude(opts, msg);
    else if (h === "codex" || h === "gemini") {
      applyMarkdown(path.join(ws, "AGENTS.md"), opts, msg);
      if (h === "gemini" || fs.existsSync(path.join(ws, "GEMINI.md"))) applyMarkdown(path.join(ws, "GEMINI.md"), opts, msg);
    } else log(`${msg.unknownHarness}: ${h}`);
  }
  if (fs.existsSync(ws)) {
    applyGitHook(ws, opts, msg);
    applyConfig(ws, opts, msg);
  }
  log(msg.done);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  run(process.argv.slice(2));
}
