#!/usr/bin/env node
// AIPEx installer. Node >= 18, no dependencies.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { aipeDir, stateDir, userDir, wsPath, runtimeDir as runtimeDirOf, runtimeDisplay, runtimeShell, assertWritable, inside } from "./scripts/lib/paths.mjs";
import { writeGuarded, removeGuarded, removeEmptyDir, removeListed, renameGuarded, makeDirGuarded } from "./scripts/lib/safe-fs.mjs";
import { MD_BEGIN, MD_END, SH_BEGIN, SH_END, stripBlock, upsertBlock } from "./scripts/lib/blocks.mjs";
import { AdapterFileError, removeOwnedMarkdown, upsertOwnedMarkdown, ownsUnder, folderUsers } from "./scripts/lib/adapter-files.mjs";
import { claudePluginEnabled } from "./scripts/lib/integration-check.mjs";
import { cli as adoptCli } from "./scripts/adopt.mjs";
import { adoptText } from "./scripts/lib/adopt-i18n.mjs";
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
import { cli as gitCli } from "./scripts/git.mjs";
import { muxCoversInstaller, clearInstallerSkip } from "./scripts/lib/git-hooks.mjs";
import { cli as runtimeGcCli } from "./scripts/runtime-gc.mjs";
import { cli as releaseCheckCli } from "./scripts/release-check.mjs";
import { recordInstallPin, recordGuardPin, removeUninstallPin, peekRemainingPins, compareSemverDesc, recordInstalled } from "./scripts/lib/runtime-pins.mjs";
import { atomicWriteJson } from "./scripts/lib/common-workspace.mjs";
import { ADAPTERS } from "./scripts/lib/harness-adapters.mjs";
import { applyNativeHooks } from "./scripts/lib/native-hooks.mjs";
import { applyNativeRoles, NATIVE_HARNESSES } from "./scripts/lib/native-roles.mjs";

const ALPHA_HARNESSES = ["cursor", "copilot", "kimi"]; // owner cannot test these yet (2026-12-02)
import crypto from "node:crypto";
import { isLang, lang as envLang } from "./scripts/lib/common-i18n.mjs";
import { describeInstall, fromText, gitOrigin } from "./scripts/lib/install-version.mjs";
import { dropTree, makeBackup, newestBackup, restoreBackup, preflightRestore, settleBackup, runtimeStatus, preserveRuntime, newestRuntimeDir, readPointer, writePointer, runtimeManifestOf, runtimeBase, stateFiles } from "./scripts/lib/install-safety.mjs";

export { MD_BEGIN, MD_END, SH_BEGIN, SH_END, stripBlock, upsertBlock, removeListed };

const MOD_DIR = path.dirname(fileURLToPath(import.meta.url));
const MARKET = "luiz-filipe-perez/aipex";
const REF_RE = /^aipex-v\d+\.\d+\.\d+$/;
const repoUrl = (env = process.env) => env.AIPEX_REPO_URL || `https://github.com/${MARKET}.git`;
const PLUGIN = "aipex@aipex";

export class UsageError extends Error {
  constructor(m) { super(m); this.code = 2; }
}
/** A failure that is not a usage mistake (backup, fetch): ends with exit 1 and its message, never a stack trace. */
export class InstallError extends Error {
  constructor(m) { super(m); this.code = 1; }
}

const T = {
  en: {
    marketFix: "the Claude settings entry for the aipex marketplace ({file}) pointed at {from}; now {to}.",
    marketManual: "could not update the Claude settings entry for the aipex marketplace ({file}): {why}. Edit it by hand: set extraKnownMarketplaces > aipex > source > ref to {to}.",
    claudeFailed: "the Claude Code plugin step failed ({cmd}, exit {code}); the plugin was not updated. Run it yourself and read its message.",
    doneFailed: "Not done: the plugin step failed (see above).",
    claudeMissing: "claude CLI not found. Run these commands yourself:",
    wrote: "wrote", removed: "removed block from", unchanged: "unchanged", deleted: "deleted",
    noAipe: "AIPe workspace not found (no .aipe/ here); only the plugin and AGENTS.md/GEMINI.md blocks are handled.",
    noGit: "not a git repository; pair guard hook skipped.",
    alpha: "alpha: not tested on a real install yet (docs/OWNER/ROTEIRO-HARNESSES.md).",
    wouldWrote: "would write", wouldRemoved: "would remove block from", wouldDeleted: "would delete", wouldRuntime: "would copy runtime to",
    dry: "[dry-run]", done: "Done.", donePending: "Done, but the plugin step is pending: run the claude commands above.", noWs: "workspace folder not found", nextMigrate: "Next: aipex migrate --workspace", unknownHarness: "unknown harness",
    cfg: "created config", run: "running", runtime: "copied runtime to",
    hookOutside: "core.hooksPath points outside this repository ({dir}); left untouched. To enable the pair guard, add this line to your pre-commit hook yourself:",
    hookForeign: "the existing pre-commit hook is not a shell script; left untouched.",
    unplugin: "To remove the Claude Code plugin run:",
    badFlag: "unknown option", needValue: "option needs a value",
    kept: "kept", keptWhy: "(user data; --uninstall --purge removes it while unmodified)", keptShared: "kept the shared aipex command, runtime and pre-commit guard: another harness here still uses them", keptFlag: "kept the shared aipex command, runtime and pre-commit guard because --keep-shared asked for it; `aipex --uninstall --harness <h>` without the flag removes them", edited: "edited since install",
    noRuntimeManifest: "runtime has no manifest; left in place:", noManifest: "no install manifest in this workspace; nothing to purge.",
    noHarness: "--harness auto found no harness (no CLI on PATH, no ~/.claude, ~/.codex or ~/.gemini, no such folder in the workspace). Pass --harness claude,codex,gemini explicitly.",
    autoPick: "auto:",
    needUninstall: "--purge and --keep-shared need --uninstall",
    shim: "shim:", shimNoBin: "--install needs an absolute AIPEX_BIN_DIR, or HOME set", shimForeign: "exists and is not an AIPEx shim; left untouched", shimWin: "not supported on Windows yet",
    pathOk: "PATH: ok", pathMissing: "PATH: missing; add this line to your shell profile yourself (AIPEx never edits it):", needInstallNotUninstall: "--install cannot be combined with --uninstall",
    guardNote: "The model guard turns on by itself after onboarding: once one account has a known billing, a subagent or harness launch without an explicit model is refused.",
    verLine: "aipex {version} ({from})", verRuntime: "runtime in use: {dir}", verNoRuntime: "runtime: not installed yet",
    backupMade: "backup of your state ({n} files): {dir}", backupSame: "backup: your state is already saved in {dir}", backupFail: "could not back up your state; nothing was installed",
    runtimeKept: "the runtime of this version changed; the old one is kept as", rtFail: "could not write the runtime; the previous one is intact",
    refBad: "--ref takes a release tag like aipex-v0.3.0, or latest", refDry: "would fetch {url} at {tag} into {dir} and run its installer", refFail: "could not fetch {tag}; nothing was installed", refDirBusy: "{dir} already exists but does not hold the installer of {tag}; move or delete that folder and run again (nothing was installed)",
    refNoTag: "no aipex-v* release tag found at {url}", refNeedsInstall: "--ref cannot be combined with --uninstall or --rollback",
    rbNone: "nothing to roll back to: no earlier runtime is recorded. Nothing was written.", rbMissing: "the earlier runtime {dir} is gone; nothing was written.",
    rbPlan: "would roll back runtime {from} -> {to}", rbDone: "rolled back runtime {from} -> {to}", rbHook: "pre-commit guard now points at {to}", rbShim: "the aipex shim now runs the installer of the earlier version; to move forward again run it with --ref <tag>",
    rbShimGone: "the installer of that version is no longer on disk ({path}); the aipex shim was left as it is", rbState: "state restored from {dir} ({n} files)", rbNoState: "state left as it is; to restore the backup too, add --with-state",
    rbNoBackup: "--with-state: no backup to restore; nothing was written.", rbBadBackup: "the backup {dir} does not match its manifest ({file}); nothing was written.", rbNeedsFlag: "--with-state needs --rollback", rbSave: "state saved before restoring: {dir}",
  },
  pt: {
    marketFix: "a entrada do aipex nos settings do Claude ({file}) apontava para {from}; agora {to}.",
    marketManual: "nao consegui atualizar a entrada do aipex nos settings do Claude ({file}): {why}. Edite voce mesmo: coloque extraKnownMarketplaces > aipex > source > ref como {to}.",
    claudeFailed: "o passo do plugin do Claude Code falhou ({cmd}, saida {code}); o plugin nao foi atualizado. Rode voce mesmo e leia a mensagem.",
    doneFailed: "Nao concluido: o passo do plugin falhou (veja acima).",
    claudeMissing: "CLI claude nao encontrada. Rode estes comandos voce mesmo:",
    wrote: "gravado", removed: "bloco removido de", unchanged: "sem mudanca", deleted: "apagado",
    noAipe: "Workspace do AIPe nao encontrado (sem .aipe/ aqui); so o plugin e os blocos de AGENTS.md/GEMINI.md sao tratados.",
    noGit: "nao e um repositorio git; gancho do pair guard ignorado.",
    alpha: "alfa: ainda nao testado numa instalacao real (docs/OWNER/ROTEIRO-HARNESSES.md).",
    wouldWrote: "gravaria", wouldRemoved: "removeria o bloco de", wouldDeleted: "apagaria", wouldRuntime: "copiaria o runtime para",
    dry: "[simulacao]", done: "Pronto.", donePending: "Pronto, mas o passo do plugin esta pendente: rode os comandos claude acima.", noWs: "pasta do workspace nao encontrada", nextMigrate: "Proximo passo: aipex migrate --workspace", unknownHarness: "harness desconhecido",
    cfg: "config criada", run: "executando", runtime: "runtime copiado para",
    hookOutside: "core.hooksPath aponta para fora deste repositorio ({dir}); nao foi tocado. Para ligar o pair guard, ponha voce mesmo esta linha no seu hook pre-commit:",
    hookForeign: "o hook pre-commit existente nao e um script shell; nao foi tocado.",
    unplugin: "Para remover o plugin do Claude Code rode:",
    badFlag: "opcao desconhecida", needValue: "a opcao precisa de um valor",
    kept: "mantido", keptShared: "mantidos o comando aipex, o runtime e o guard do pre-commit compartilhados: outro harness aqui ainda os usa", keptWhy: "(dado do usuario; --uninstall --purge remove enquanto nao editado)", keptFlag: "mantidos o comando aipex, o runtime e o guard do pre-commit compartilhados porque --keep-shared pediu; `aipex --uninstall --harness <h>` sem a flag os remove", edited: "editado depois da instalacao",
    noRuntimeManifest: "runtime sem manifesto; deixado no lugar:", noManifest: "sem manifesto de instalacao neste workspace; nada a remover.",
    noHarness: "--harness auto nao achou nenhum harness (sem CLI no PATH, sem ~/.claude, ~/.codex ou ~/.gemini, sem essa pasta no workspace). Passe --harness claude,codex,gemini explicitamente.",
    autoPick: "auto:", needUninstall: "--purge e --keep-shared exigem --uninstall",
    shim: "atalho:", shimNoBin: "--install precisa de AIPEX_BIN_DIR absoluto ou de HOME definido", shimForeign: "existe e nao e um atalho do AIPEx; nao foi tocado", shimWin: "ainda nao suportado no Windows",
    pathOk: "PATH: ok", pathMissing: "PATH: faltando; ponha voce mesmo esta linha no seu perfil do shell (o AIPEx nunca o edita):", needInstallNotUninstall: "--install nao combina com --uninstall",
    guardNote: "A guarda de modelo liga sozinha depois do onboarding: quando uma conta tiver a cobranca conhecida, subagente ou abertura de assistente sem modelo explicito e recusado.",
    verLine: "aipex {version} ({from})", verRuntime: "runtime em uso: {dir}", verNoRuntime: "runtime: ainda nao instalado",
    backupMade: "copia de seguranca do seu estado ({n} arquivos): {dir}", backupSame: "copia de seguranca: seu estado ja esta guardado em {dir}", backupFail: "nao foi possivel guardar o seu estado; nada foi instalado",
    runtimeKept: "o runtime desta versao mudou; o antigo foi guardado como", rtFail: "nao foi possivel gravar o runtime; o anterior esta intacto",
    refBad: "--ref recebe uma tag de release como aipex-v0.3.0, ou latest", refDry: "buscaria {url} em {tag} para {dir} e rodaria o instalador de la", refFail: "nao foi possivel buscar {tag}; nada foi instalado", refDirBusy: "{dir} ja existe mas nao tem o instalador de {tag}; mova ou apague essa pasta e rode de novo (nada foi instalado)",
    refNoTag: "nenhuma tag de release aipex-v* em {url}", refNeedsInstall: "--ref nao combina com --uninstall nem com --rollback",
    rbNone: "nada para voltar: nenhum runtime anterior registrado. Nada foi gravado.", rbMissing: "o runtime anterior {dir} nao existe mais; nada foi gravado.",
    rbPlan: "voltaria o runtime {from} -> {to}", rbDone: "runtime revertido {from} -> {to}", rbHook: "o guarda de pre-commit agora aponta para {to}", rbShim: "o atalho aipex agora roda o instalador da versao anterior; para avancar de novo rode-o com --ref <tag>",
    rbShimGone: "o instalador dessa versao nao esta mais no disco ({path}); o atalho aipex ficou como estava", rbState: "estado restaurado de {dir} ({n} arquivos)", rbNoState: "estado deixado como esta; para restaurar a copia de seguranca tambem, acrescente --with-state",
    rbNoBackup: "--with-state: nao ha copia de seguranca para restaurar; nada foi gravado.", rbBadBackup: "a copia de seguranca {dir} nao confere com o manifesto ({file}); nada foi gravado.", rbNeedsFlag: "--with-state exige --rollback", rbSave: "estado guardado antes de restaurar: {dir}",
  },
  es: {
    marketFix: "la entrada de aipex en los settings de Claude ({file}) apuntaba a {from}; ahora {to}.",
    marketManual: "no pude actualizar la entrada de aipex en los settings de Claude ({file}): {why}. Edítala tú mismo: pon extraKnownMarketplaces > aipex > source > ref en {to}.",
    claudeFailed: "falló el paso del plugin de Claude Code ({cmd}, salida {code}); el plugin no se actualizó. Ejecútalo tú mismo y lee su mensaje.",
    doneFailed: "No terminado: falló el paso del plugin (mira arriba).",
    claudeMissing: "No se encontró la CLI claude. Ejecuta tú mismo estos comandos:",
    wrote: "escrito", removed: "bloque eliminado de", unchanged: "sin cambios", deleted: "eliminado",
    noAipe: "No se encontró el workspace de AIPe (no hay .aipe/ aquí); solo se tratan el plugin y los bloques de AGENTS.md/GEMINI.md.",
    noGit: "no es un repositorio git; se omitió el hook del pair guard.",
    alpha: "alfa: aún sin probar en una instalación real (docs/OWNER/ROTEIRO-HARNESSES.md).",
    wouldWrote: "escribiría", wouldRemoved: "eliminaría el bloque de", wouldDeleted: "eliminaría", wouldRuntime: "copiaría el runtime a",
    dry: "[simulacro]", done: "Listo.", donePending: "Listo, pero el paso del plugin está pendiente: ejecuta los comandos claude de arriba.", noWs: "no se encontró la carpeta del workspace", nextMigrate: "Siguiente paso: aipex migrate --workspace", unknownHarness: "harness desconocido",
    cfg: "config creada", run: "ejecutando", runtime: "runtime copiado a",
    hookOutside: "core.hooksPath apunta fuera de este repositorio ({dir}); no se tocó. Para activar el pair guard, añade tú mismo esta línea a tu hook pre-commit:",
    hookForeign: "el hook pre-commit existente no es un script de shell; no se tocó.",
    unplugin: "Para quitar el plugin de Claude Code ejecuta:",
    badFlag: "opción desconocida", needValue: "la opción necesita un valor",
    kept: "conservado", keptShared: "se conservan el comando aipex, el runtime y la guarda del pre-commit compartidos: otro harness aquí aún los usa", keptWhy: "(datos del usuario; --uninstall --purge lo elimina mientras no se edite)", keptFlag: "se conservan el comando aipex, el runtime y la guarda del pre-commit compartidos porque --keep-shared lo pidió; `aipex --uninstall --harness <h>` sin la bandera los elimina", edited: "editado después de la instalación",
    noRuntimeManifest: "el runtime no tiene manifiesto; se dejó en su lugar:", noManifest: "no hay manifiesto de instalación en este workspace; nada que purgar.",
    noHarness: "--harness auto no encontró ningún harness (sin CLI en el PATH, sin ~/.claude, ~/.codex ni ~/.gemini, sin esa carpeta en el workspace). Pasa --harness claude,codex,gemini de forma explícita.",
    autoPick: "auto:", needUninstall: "--purge y --keep-shared requieren --uninstall",
    shim: "atajo:", shimNoBin: "--install necesita un AIPEX_BIN_DIR absoluto o HOME definido", shimForeign: "existe y no es un atajo de AIPEx; no se tocó", shimWin: "aún no es compatible con Windows",
    pathOk: "PATH: ok", pathMissing: "PATH: falta; añade tú mismo esta línea a tu perfil de shell (AIPEx nunca lo edita):", needInstallNotUninstall: "--install no se puede combinar con --uninstall",
    guardNote: "La guarda de modelo se activa sola después del onboarding: cuando una cuenta tenga la facturación conocida, se rechaza lanzar un subagente o un harness sin modelo explícito.",
    verLine: "aipex {version} ({from})", verRuntime: "runtime en uso: {dir}", verNoRuntime: "runtime: aún no instalado",
    backupMade: "copia de seguridad de tu estado ({n} archivos): {dir}", backupSame: "copia de seguridad: tu estado ya está guardado en {dir}", backupFail: "no se pudo guardar tu estado; no se instaló nada",
    runtimeKept: "el runtime de esta versión cambió; el antiguo se conservó como", rtFail: "no se pudo escribir el runtime; el anterior está intacto",
    refBad: "--ref recibe una etiqueta de release como aipex-v0.3.0, o latest", refDry: "traería {url} en {tag} a {dir} y ejecutaría su instalador", refFail: "no se pudo traer {tag}; no se instaló nada", refDirBusy: "{dir} ya existe pero no tiene el instalador de {tag}; mueve o borra esa carpeta y ejecuta otra vez (no se instaló nada)",
    refNoTag: "no hay ninguna etiqueta de release aipex-v* en {url}", refNeedsInstall: "--ref no se combina con --uninstall ni con --rollback",
    rbNone: "nada a lo que volver: no hay un runtime anterior registrado. No se escribió nada.", rbMissing: "el runtime anterior {dir} ya no existe; no se escribió nada.",
    rbPlan: "volvería el runtime {from} -> {to}", rbDone: "runtime revertido {from} -> {to}", rbHook: "la guarda de pre-commit ahora apunta a {to}", rbShim: "el atajo aipex ahora ejecuta el instalador de la versión anterior; para avanzar otra vez ejecútalo con --ref <tag>",
    rbShimGone: "el instalador de esa versión ya no está en el disco ({path}); el atajo aipex se dejó como estaba", rbState: "estado restaurado desde {dir} ({n} archivos)", rbNoState: "estado dejado como está; para restaurar también la copia de seguridad, añade --with-state",
    rbNoBackup: "--with-state: no hay copia de seguridad que restaurar; no se escribió nada.", rbBadBackup: "la copia de seguridad {dir} no coincide con su manifiesto ({file}); no se escribió nada.", rbNeedsFlag: "--with-state exige --rollback", rbSave: "estado guardado antes de restaurar: {dir}",
  },
};

export const I18N_TABLES = { T };

export function pickLang(arg, env = process.env) {
  if (isLang(arg)) return arg;
  return envLang(env);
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

/** The runtime files of this tree: `{ rel: Buffer }`. */
function runtimeSource(mod = MOD_DIR) {
  return Object.fromEntries(["scripts", "method", "package.json"].flatMap((r) => listFiles(mod, r)).map((rel) => [rel, fs.readFileSync(path.join(mod, rel))]));
}

/** Where this installer came from, recorded in the runtime manifest (spec 044 R8). `installer` lets --rollback point the shim back here. */
function originOf(opts) {
  const o = opts.origin || gitOrigin(MOD_DIR);
  // `installer` is kept only for a fetched release (relative to the user folder): a path into a checkout would put the clone's location in a generated file.
  const self = realOr(fileURLToPath(import.meta.url));
  const rel = path.relative(realOr(userDir()), self);
  return { source: o.source, ref: o.ref, commit: o.commit, ...(rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? { installer: posix(rel) } : {}) };
}

/**
 * Copies the scripts and method docs to a stable place, so hooks never point into the npx cache.
 * Spec 044 R11: a runtime folder is never overwritten in place. The new copy is built next to it and swapped in; when the folder of this
 * version already exists with other content, that content is kept as `<version>-prev.<hash>`. A failure leaves the old folder intact.
 */
export function installRuntime(opts, msg, env = process.env) {
  const dest = assertWritable(runtimeDir(env));
  if (opts.dry) return opts.log(`${msg.dry} ${msg.runtime} ${dest}`);
  const ver = version();
  const src = runtimeSource();
  const st = runtimeStatus(dest, src);
  const files = Object.entries(src).map(([rel, buf]) => ({ path: rel, kind: "runtime", sha256: sha(buf) }));
  const body = { origin: originOf(opts), files };
  const before = readPointer(env);
  const was = before ? before.current : newestRuntimeDir(env);
  let kept = null;
  if (st === "same") writeManifest(path.join(dest, "manifest.json"), body, [userDir(env)]);
  else {
    const stage = path.join(runtimeBase(env), `.staging-${process.pid}`);
    try {
      dropTree(stage, env);
      for (const [rel, buf] of Object.entries(src)) writeGuarded(path.join(stage, rel), buf, [userDir(env)]);
      writeManifest(path.join(stage, "manifest.json"), body, [userDir(env)]);
      if (st === "different") kept = preserveRuntime(dest, ver, env);
      renameGuarded(stage, dest, [userDir(env)]);
    } catch (e) {
      try { dropTree(stage, env); } catch {}
      if (e && e.code !== "SCHEMA_NEWER") throw Object.assign(new Error(`${msg.rtFail}: ${e.message}`), { code: 1, cause: e });
      throw e;
    }
  }
  const prevDir = was === ver ? (kept || (before && before.current === ver ? before.previous : null)) : was;
  writePointer(env, ver, prevDir && prevDir !== ver ? prevDir : null);
  if (kept) opts.log(`${msg.runtimeKept} ${path.join(runtimeBase(env), kept)}`);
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

/** True when a harness NOT being removed still has something of AIPEx in `ws` (its instruction block or recorded native files). Read-only. */
export function othersInstalled(ws, removing) {
  // Claude installs by plugin and leaves nothing in the workspace: count it when aipex@aipex is enabled (same reading as the integration report).
  if (!removing.includes("claude") && claudePluginEnabled(ws)) return true;
  // A block file shared with a harness being removed (AGENTS.md: codex, cursor, copilot, kimi) goes with it, so it proves nothing here.
  const going = new Set(removing.map((h) => ADAPTERS[h]?.install.file).filter(Boolean));
  for (const [h, a] of Object.entries(ADAPTERS)) {
    if (removing.includes(h)) continue;
    try {
      if (a.install.kind === "markdown" && !going.has(a.install.file)) {
        const f = path.join(ws, a.install.file);
        if (fs.existsSync(f) && fs.readFileSync(f, "utf8").includes(MD_BEGIN)) return true;
      }
      if (ownsUnder(ws, a.detect.dir) || (folderUsers(ws, ".agents/skills") || []).includes(h)) return true;
    } catch { /* an unreadable record is not proof of use */ }
  }
  return false;
}

export function uninstallState(ws, opts, msg) {
  if (opts.keepShared) return opts.log(opts.keptByFlag ? msg.keptFlag : msg.keptShared); // the flag, or another harness here that still uses the runtime and its pin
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
  try { return applyMarkdownBlock(file, opts, msg); } catch (e) {
    // D-D: a refusal from the ownership layer reaches the person as one line in their language, with the file name and no stack.
    if (!(e instanceof AdapterFileError)) throw e;
    throw new InstallError(new AdapterFileError(e.kind, path.relative(opts.workspace, file) || file).messages[pickLang(opts.lang)]);
  }
}

function applyMarkdownBlock(file, opts, msg) {
  assertWritable(file, { roots: [opts.workspace] });
  const exists = fs.existsSync(file);
  const cur = exists ? fs.readFileSync(file, "utf8") : "";
  if (opts.uninstall) {
    if (!exists || !cur.includes(MD_BEGIN)) return;
    const next = removeOwnedMarkdown(cur, MD_BEGIN, MD_END);
    if (opts.dry) return opts.log(`${msg.dry} ${msg.removed} ${file}`);
    if (next.trim() === "") { removeGuarded(file, [opts.workspace]); return opts.log(`${msg.deleted} ${file}`); }
    writeGuarded(file, next, [opts.workspace]);
    return opts.log(`${msg.removed} ${file}`);
  }
  const next = upsertOwnedMarkdown(cur, MD_BEGIN, MD_END, renderFragment());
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

const GUARD_LINE = (rt = version()) =>
  `node "${runtimeShell(rt)}/scripts/pair-guard.mjs" || exit $?`;
const GUARD_BODY = (rt = version()) =>
  `g="${runtimeShell(rt)}/scripts/pair-guard.mjs"\n` +
  `if [ -f "$g" ]; then node "$g" || exit $?; else echo "aipex: guard not found, skipped" >&2; fi`;

/** Puts the guard block right after the shebang and the `set -...` lines that follow it; moves an existing block there. */
export function placeGuardFirst(text, body) {
  const block = `${SH_BEGIN}\n${body.replace(/\n+$/, "")}\n${SH_END}\n`;
  let rest = text;
  for (let n = 0; rest.includes(SH_BEGIN) && n < 64; n++) rest = stripBlock(rest, SH_BEGIN, SH_END); // every copy, not only the first
  const head = /^(#![^\n]*\n?)?((?:set[ \t]+-[^\n]*\n)*)/.exec(rest)[0];
  const gap = head === "" ? "" : head.endsWith("\n") ? "\n" : "\n\n";
  return head + gap + block + rest.slice(head.length);
}

export function applyGitHook(ws, opts, msg) {
  const rt = opts.runtimeKey || version();
  const h = hooksDir(ws);
  if (!h) return opts.log(msg.noGit);
  if (h.outside) {
    if (!opts.uninstall) {
      if (!opts.dry) recordGuardPin(rt);
      opts.log(`${msg.hookOutside.replace("{dir}", h.outside)}\n  ${GUARD_LINE(rt)}`);
    }
    return;
  }
  if (!opts.uninstall && muxCoversInstaller(ws, opts.log, process.env, opts.dry)) return; // spec 047 R11
  const file = assertWritable(path.join(h.dir, "pre-commit"), { roots: h.roots });
  const exists = fs.existsSync(file);
  const cur = exists ? fs.readFileSync(file, "utf8") : "";
  if (opts.uninstall) {
    if (!opts.dry) clearInstallerSkip(ws); // the user took AIPEx out on purpose: restore must not warn about a block that was never meant to come back
    if (!exists || !cur.includes(SH_BEGIN)) return;
    let next = cur;
    for (let n = 0; next.includes(SH_BEGIN) && n < 64; n++) next = stripBlock(next, SH_BEGIN, SH_END); // every copy
    const onlyShebang = next.replace(/^#!.*\n?/, "").trim() === "";
    if (opts.dry) return opts.log(`${msg.dry} ${msg.removed} ${file}`);
    if (onlyShebang) removeGuarded(file, h.roots); else writeGuarded(file, next, h.roots);
    return opts.log(`${msg.removed} ${file}`);
  }
  const shebang = /^#!(.*)\n/.exec(cur);
  if (shebang && !/\b(sh|bash|zsh|dash)\b/.test(shebang[1])) return opts.log(`${msg.hookForeign} ${file}`);
  const base = exists ? cur : "#!/bin/sh\n";
  // the guard goes first (after the shebang and its `set -` lines): an exit in the user's code, indented or not, must not skip it
  const next = placeGuardFirst(base, GUARD_BODY(rt));
  touch(opts, file, "block", GUARD_BODY(rt));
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

/** Spec 044 R13: a tagged install pins the plugin marketplace to the same tag (`owner/repo#tag`, which the Claude CLI accepts); a checkout follows the default branch. */
export function pluginSource(opts) {
  const o = opts.origin || gitOrigin(MOD_DIR);
  return o.source === "tag" && o.ref ? `${MARKET}#${o.ref}` : MARKET;
}

/** Spec 044 R13: the Claude CLI refuses `marketplace add` when its source differs from the `extraKnownMarketplaces.aipex` entry of the user settings (the ref of the previous release). Only that entry, only when it is this repository, is moved to the wanted ref; everything else in the file stays. */
export function alignMarketplaceEntry(opts, msg) {
  const dir = process.env.CLAUDE_CONFIG_DIR || path.join(process.env.HOME || process.env.USERPROFILE || "", ".claude");
  let file = path.join(dir, "settings.json");
  const want = pluginSource(opts).split("#")[1];
  let from = "-";
  try {
    // settings.json is often a symlink to a file shared between accounts: write the real file, keep the link.
    try { file = fs.realpathSync(file); } catch (e) { if (e && e.code === "ENOENT") return; throw e; }
    const s = JSON.parse(fs.readFileSync(file, "utf8"));
    const known = (s && s.extraKnownMarketplaces) || {};
    const src = known[PLUGIN.split("@")[1]] && known[PLUGIN.split("@")[1]].source;
    if (!src || src.source !== "github" || src.repo !== MARKET) return;
    if ((src.ref || undefined) === want) return;
    from = src.ref || "-";
    if (want) src.ref = want; else delete src.ref;
    writeGuarded(file, JSON.stringify(s, null, 2) + "\n", [path.dirname(file)]);
    opts.log(msg.marketFix.replace("{file}", file).replace("{from}", from).replace("{to}", want || "-"));
  } catch (e) {
    // never takes the installer down: say what to change by hand; the marketplace add that follows reports its own failure.
    opts.log(msg.marketManual.replace("{file}", file).replace("{why}", String((e && (e.code || e.message)) || e).split("\n")[0]).replace("{to}", want || "-"));
    opts.failed = true; opts.code = 1; // the entry still needs the manual edit: never "Done"
  }
}

export function applyClaude(opts, msg) {
  const scope = opts.scope || "user";
  const cmds = opts.uninstall
    ? [["plugin", "uninstall", PLUGIN, "--scope", scope]]
    : [["plugin", "marketplace", "add", pluginSource(opts)], ["plugin", "install", PLUGIN, "--scope", scope], ["plugin", "update", PLUGIN, "--scope", scope]];
  const shell = process.platform === "win32";
  const have = !opts.dry && spawnSync("claude", ["--version"], { encoding: "utf8", shell }).status === 0;
  if (opts.uninstall || !have) {
    opts.log(opts.dry ? `${msg.dry} ${msg.run}:` : opts.uninstall ? msg.unplugin : msg.claudeMissing);
    for (const c of cmds) opts.log("  claude " + c.join(" "));
    if (!opts.uninstall) { opts.log(msg.guardNote); if (!opts.dry) opts.pending = true; }
    return;
  }
  alignMarketplaceEntry(opts, msg);
  for (const c of cmds) {
    opts.log(`${msg.run}: claude ${c.join(" ")}`);
    const r = spawnSync("claude", c, { stdio: "inherit", shell, cwd: opts.workspace });
    if (r.status !== 0) {
      // install and update are one step for a person: the same command list is what to run by hand.
      opts.log(msg.claudeFailed.replace("{cmd}", "claude " + c.join(" ")).replace("{code}", String(r.status ?? r.signal ?? r.error?.code ?? "?")));
      opts.failed = true; opts.code = 1;
      return;
    }
  }
  opts.log(msg.guardNote);
}

// 020 §8: one installer per `install.kind` of the adapter table (scripts/lib/harness-adapters.mjs).
const INSTALLERS = {
  plugin: (_install, _ws, opts, msg) => applyClaude(opts, msg),
  markdown: (install, ws, opts, msg) => applyMarkdown(path.join(ws, install.file), opts, msg),
};

/** Spec 046 F3: native roles and skills of a chosen harness, through the F2 ownership layer. A refusal is one line in the person's language. */
function applyNative(harness, ws, opts, msg, { check = false } = {}) {
  // Like the state folder, native files need an AIPe workspace: a plain folder keeps the Markdown block only (Spec 038).
  // Removal does not: the ownership manifest lives in .aipex/, so it cleans up even when .aipe is gone.
  if (!opts.uninstall && !fs.existsSync(aipeDir(ws))) return;
  const lang = pickLang(opts.lang);
  try {
    // `check` is a dry pass over the whole plan: a collision or an edited file is refused before anything at all is written.
    const r = applyNativeRoles(ws, harness, { uninstall: opts.uninstall, dry: opts.dry || check, lang, runtime: runtimeDisplay(version()), alsoRemoving: opts.harness });
    // F4 part 2: the hook items. A shell form of the runtime path: a tilde does not expand inside the double quotes of a hook command.
    const h = applyNativeHooks(ws, harness, { uninstall: opts.uninstall, dry: opts.dry || check, lang, runtime: runtimeShell(version()) });
    if (check) return;
    for (const l of [...r.lines, ...h.lines]) opts.log(l);
  } catch (e) {
    if (!(e instanceof AdapterFileError)) throw e;
    throw new InstallError(e.messages[lang]);
  }
}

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
export function applyShim(opts, msg, env = process.env, installer = null) {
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
    const target = installer || realOr(fileURLToPath(import.meta.url));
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
    else if (a === "--keep-shared") o.keepSharedFlag = true;
    else if (a === "--install") o.install = true;
    else if (a === "--rollback") o.rollback = true;
    else if (a === "--with-state") o.withState = true;
    else if (a === "--ref") o.ref = val(i, a), i++;
    else if (a === "--workspace") {
      o.workspace = path.resolve(val(i, a)), i++;
      if (!fs.existsSync(o.workspace)) throw new UsageError(`${msg.noWs}: ${o.workspace}`);
    }
    else if (a === "--harness") o.harness = val(i, a).split(",").map((s) => s.trim()).filter(Boolean), i++;
    else if (a === "--lang") o.lang = val(i, a), i++;
    else if (a === "--scope") o.scope = val(i, a), i++;
    else throw new UsageError(`${msg.badFlag}: ${a}`);
  }
  if ((o.purge || o.keepSharedFlag) && !o.uninstall) throw new UsageError(msg.needUninstall);
  if (o.install && o.uninstall) throw new UsageError(msg.needInstallNotUninstall);
  if (o.withState && !o.rollback) throw new UsageError(msg.rbNeedsFlag);
  if (o.ref && (o.uninstall || o.rollback)) throw new UsageError(msg.refNeedsInstall);
  if (o.ref && o.ref !== "latest" && !REF_RE.test(o.ref)) throw new UsageError(msg.refBad);
  if (o.rollback && o.uninstall) throw new UsageError(msg.refNeedsInstall);
  if (o.install && process.platform !== "win32" && !shimBin(process.env)) throw new UsageError(msg.shimNoBin);
  return o;
}


/** Spec 044 R10: before any write over an existing install, the state is copied to `~/.aipex/backups/`. A failure aborts the install. */
export function backupFirst(opts, msg, ws, env = process.env) {
  const was = readPointer(env);
  const from = (was && was.current) || newestRuntimeDir(env) || "unknown";
  try { return makeBackup({ env, ws, fromVersion: from, rotate: false }); } catch (e) { throw new InstallError(`${msg.backupFail}: ${e.message}`); }
}

/** Closes the backup of `backupFirst`: an install that wrote nothing to the state leaves no new copy; otherwise says where the copy is. */
export function backupSettle(r, opts, msg, ws, env = process.env) {
  if (!r) return;
  const how = settleBackup(r, { env, ws });
  if (how === "dropped") return;
  opts.log(r.skipped ? msg.backupSame.replace("{dir}", r.dir) : msg.backupMade.replace("{n}", r.files).replace("{dir}", r.dir));
}

/** `--ref`: the newest release tag at the repository, or the one asked for. */
function resolveRef(ref, msg, env = process.env) {
  if (ref !== "latest") return ref;
  const url = repoUrl(env);
  const r = spawnSync("git", ["ls-remote", "--tags", "--refs", url, "aipex-v*"], { encoding: "utf8", timeout: 60000 });
  const tags = r.status === 0 ? r.stdout.split("\n").map((l) => l.split("refs/tags/")[1]).filter((t) => t && REF_RE.test(t)) : [];
  if (!tags.length) throw new InstallError(msg.refNoTag.replace("{url}", url));
  return tags.sort((a, b) => compareSemverDesc(a.slice(7), b.slice(7)))[0];
}

/**
 * `--ref <tag>`: gets that release into `~/.aipex/src/<tag>/` (once; a tag does not change) and runs ITS installer, so the person gets
 * exactly the tagged code whatever checkout they started from. Returns the exit code, or null when this installer already is that tag.
 */
function installFromRef(argv, o, msg, log, env = process.env) {
  if (env.AIPEX_REEXEC === "1") return null;
  const tag = resolveRef(o.ref, msg, env);
  const here = gitOrigin(MOD_DIR);
  if (here.source === "tag" && here.ref === tag) return null;
  const url = repoUrl(env);
  const dir = path.join(userDir(env), "src", tag);
  if (o.dry) { log(`${msg.dry} ${msg.refDry.replace("{url}", url).replace("{tag}", tag).replace("{dir}", dir)}`); return 0; }
  const inner = path.join(dir, "aipex", "install.mjs");
  if (!fs.existsSync(inner)) {
    assertWritable(dir);
    if (fs.existsSync(dir)) throw new InstallError(msg.refDirBusy.replace("{dir}", dir).replace("{tag}", tag)); // a folder is there but holds no installer: never clone into it
    const tmp = `${dir}.tmp-${process.pid}`;
    dropTree(tmp, env);
    makeDirGuarded(path.dirname(tmp), [userDir(env)]);
    const c = spawnSync("git", ["clone", "--quiet", "--depth", "1", "--branch", tag, url, tmp], { encoding: "utf8", timeout: 300000 });
    if (c.status !== 0 || !fs.existsSync(path.join(tmp, "aipex", "install.mjs"))) {
      dropTree(tmp, env);
      throw new InstallError(`${msg.refFail.replace("{tag}", tag)}${c.stderr ? `: ${c.stderr.trim().split("\n").pop()}` : ""}`);
    }
    try { renameGuarded(tmp, dir, [userDir(env)]); } catch (e) { dropTree(tmp, env); throw new InstallError(msg.refDirBusy.replace("{dir}", dir).replace("{tag}", tag)); }
  }
  const bk = backupFirst({ log }, msg, o.workspace, env);
  const rest = [];
  for (let i = 0; i < argv.length; i++) { if (argv[i] === "--ref") { i++; continue; } rest.push(argv[i]); }
  const r = spawnSync(process.execPath, [inner, ...rest], { stdio: "inherit", env: { ...env, AIPEX_REEXEC: "1" } });
  backupSettle(bk, { log }, msg, o.workspace, env);
  return r.status ?? 1;
}

/** Inside the managed block of the Markdown files the install recorded, the runtime path of `from` becomes that of `to`. */
function retargetMarkdown(ws, from, to, opts) {
  const m = readJson(wsPath(ws, "manifest"));
  for (const e of (m && Array.isArray(m.files) ? m.files : [])) {
    if (!e || e.kind !== "block" || typeof e.path !== "string" || path.isAbsolute(e.path) || !e.path.endsWith(".md")) continue;
    const f = path.resolve(ws, e.path);
    let cur;
    try { assertWritable(f, { roots: [ws] }); cur = fs.readFileSync(f, "utf8"); } catch { continue; }
    const a = cur.indexOf(MD_BEGIN), b = cur.indexOf(MD_END);
    if (a < 0 || b < a) continue;
    const block = cur.slice(a, b).replaceAll(runtimeDisplay(from), runtimeDisplay(to));
    if (block !== cur.slice(a, b)) writeGuarded(f, cur.slice(0, a) + block + cur.slice(b), [ws]);
  }
}

/**
 * `aipex --rollback [--with-state] [--dry-run]` (spec 044 R12): the runtime recorded as previous becomes the current one again:
 * the pre-commit guard, the runtime pin and the shim point at it. With `--with-state` the state of the newest backup is restored too
 * (the state as it is now is saved first). Nothing is written when there is nothing to go back to.
 */
export function rollback(ws, opts, msg, env = process.env) {
  const ptr = readPointer(env);
  if (!ptr || !ptr.previous) throw new UsageError(msg.rbNone);
  const toDir = path.join(runtimeBase(env), ptr.previous);
  if (!runtimeManifestOf(toDir) || !fs.existsSync(path.join(toDir, "scripts", "pair-guard.mjs"))) throw new UsageError(msg.rbMissing.replace("{dir}", toDir));
  const { current: from, previous: to } = ptr;
  let b = null;
  if (opts.withState) {
    b = newestBackup(env);
    if (!b) throw new UsageError(msg.rbNoBackup);
    if (b.bad) throw new UsageError(msg.rbBadBackup.replace("{dir}", b.dir).replace("{file}", b.bad));
    preflightRestore(b, { env, ws }); // every destination and every restored byte is checked before the first write (A1)
  }
  const dry = opts.dry ? `${msg.dry} ` : "";
  if (opts.dry) opts.log(`${dry}${msg.rbPlan.replace("{from}", from).replace("{to}", to)}`);
  if (opts.dry) { opts.log(`${dry}${b ? msg.rbState.replace("{dir}", b.dir).replace("{n}", b.manifest.files.length) : msg.rbNoState}`); return 0; }
  if (b) {
    let saved;
    try { saved = makeBackup({ env, ws, fromVersion: from, kind: "rollback-" }); } catch (e) { throw new InstallError(`${msg.backupFail}: ${e.message}`); }
    if (saved && !saved.skipped) opts.log(msg.rbSave.replace("{dir}", saved.dir));
    opts.log(msg.rbState.replace("{dir}", b.dir).replace("{n}", restoreBackup(b, { env, ws })));
  } else opts.log(msg.rbNoState);
  applyGitHook(ws, { ...opts, runtimeKey: to }, msg);
  recordInstallPin(ws, to);
  retargetMarkdown(ws, from, to, opts);
  const rel = (runtimeManifestOf(toDir) || {}).origin && runtimeManifestOf(toDir).origin.installer;
  const installer = typeof rel === "string" && !path.isAbsolute(rel) && !rel.split("/").includes("..") ? path.join(userDir(env), ...rel.split("/")) : null;
  const bin = process.platform === "win32" ? null : shimBin(env);
  if (bin && fs.existsSync(path.join(bin, "aipex"))) {
    if (typeof installer === "string" && fs.existsSync(installer)) { applyShim(opts, msg, env, installer); opts.log(msg.rbShim); }
    else opts.log(msg.rbShimGone.replace("{path}", installer || "-"));
  }
  writePointer(env, to, from);
  opts.log(msg.rbDone.replace("{from}", from).replace("{to}", to)); // the success line comes last, after everything was written
  return 0;
}

/** `aipex --version`: which AIPEx this is, where it came from, and the runtime in use. */
export function versionReport(lang, env = process.env) {
  const msg = T[lang] || T.en;
  const d = describeInstall(MOD_DIR);
  const ptr = readPointer(env);
  const rt = ptr && fs.existsSync(path.join(runtimeBase(env), ptr.current)) ? runtimeDisplay(ptr.current) : null;
  return { data: { version: d.version, source: d.source, ref: d.ref, commit: d.commit, runtime: ptr ? ptr.current : null },
    lines: [msg.verLine.replace("{version}", d.version).replace("{from}", fromText(d, lang)), rt ? msg.verRuntime.replace("{dir}", rt) : msg.verNoRuntime] };
}

export const COMMANDS = {
  git: "opt-in local git hooks: hooks enable --local|status|restore; branch register|status|check",
  install: "(no command) install or update AIPEx here: --workspace <dir> --harness claude,codex,gemini|auto --dry-run --uninstall [--purge] [--keep-shared] --install (also puts an aipex shim on PATH) --ref <tag>|latest (install a release) --rollback [--with-state] (go back to the previous install)",
  version: "which AIPEx this is and where it came from (also: --version); --json",
  init: "first-run setup: accounts, limits, router (needs a person at a terminal)",
  status: "where am I: role, config, limits, router, cortex; ends with the next step",
  doctor: "check the setup; --budget, --json",
  config: "show or change effective configuration (config show --effective; set, unset, profile, undo...)",
  limits: "plan limits per account",
  account: "add an account (account add)",
  route: "pick a harness and model for a task (route --kind <k>)",
  adjust: "project adjustments: add, list, show, edit, pause, remove, approve",
  report: "draft a problem report: draft, list, show, send (nothing is sent without your yes)",
  adopt: "rename an aipe-* work folder to aipex-* keeping paths and history (adopt <folder> --dry-run; adopt --undo <record>)",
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
// 043: the command list is English (core); a person reads it in their language through these one-line texts.
const COMMANDS_PT = {
  git: "hooks git locais opcionais: hooks enable --local|status|restore; branch register|status|check",
  install: "(sem comando) instala ou atualiza o AIPEx aqui: --workspace <pasta> --harness claude,codex,gemini|auto --dry-run --uninstall [--purge] [--keep-shared] --install (também põe um atalho aipex no PATH) --ref <tag>|latest (instala uma release) --rollback [--with-state] (volta para a instalação anterior)",
  version: "mostra qual AIPEx é este e de onde veio (também: --version); --json",
  init: "primeira configuração: contas, limites, roteador (precisa de uma pessoa num terminal)",
  status: "onde estou: papel, config, limites, roteador, cortex; termina com o próximo passo",
  doctor: "confere a instalação; --budget, --json",
  config: "mostra ou muda a configuração efetiva (config show --effective; set, unset, profile, undo...)",
  limits: "limites do plano por conta",
  account: "adiciona uma conta (account add)",
  route: "escolhe assistente e modelo para uma tarefa (route --kind <k>)",
  adjust: "ajustes do projeto: add, list, show, edit, pause, remove, approve",
  report: "rascunha um relato de problema: draft, list, show, send (nada é enviado sem o seu sim)",
  adopt: "renomeia uma pasta de trabalho aipe-* para aipex-* mantendo caminhos e histórico (adopt <pasta> --dry-run; adopt --undo <registro>)",
  role: "role assert: confere a leitura de volta do papel da sessão",
  "release-check": "relatório dos portões de release (scripts, não publicado)",
  migrate: "migra o layout do estado (--dry-run primeiro)",
  pause: "pausa as regras do AIPEx (resume desfaz)",
  catalog: "catálogo de modelos", spend: "registro de gastos", value: "registro de valor líquido", learn: "pisos aprendidos", cortex: "worker de raciocínio pesado",
  handoff: "passagem de liderança", hints: "dicas do Agentistics on|off", agentistics: "adaptador do Agentistics", runtime: "limpeza do runtime (gc)",
  "sync-upstream": "arquivos de política upstream propostos", package: "monta pacotes de marketplace: gemini|cursor|copilot|all",
};
const COMMANDS_ES = {
  git: "hooks git locales opcionales: hooks enable --local|status|restore; branch register|status|check",
  install: "(sin comando) instala o actualiza AIPEx aquí: --workspace <carpeta> --harness claude,codex,gemini|auto --dry-run --uninstall [--purge] [--keep-shared] --install (también pone un atajo aipex en el PATH) --ref <tag>|latest (instala una release) --rollback [--with-state] (vuelve a la instalación anterior)",
  version: "muestra qué AIPEx es este y de dónde viene (también: --version); --json",
  init: "primera configuración: cuentas, límites, enrutador (necesita una persona en una terminal)",
  status: "dónde estoy: rol, config, límites, enrutador, cortex; termina con el siguiente paso",
  doctor: "revisa la instalación; --budget, --json",
  config: "muestra o cambia la configuración efectiva (config show --effective; set, unset, profile, undo...)",
  limits: "límites del plan por cuenta",
  account: "añade una cuenta (account add)",
  route: "elige harness y modelo para una tarea (route --kind <k>)",
  adjust: "ajustes del proyecto: add, list, show, edit, pause, remove, approve",
  report: "redacta un reporte de problema: draft, list, show, send (no se envía nada sin tu sí)",
  adopt: "renombra una carpeta de trabajo aipe-* a aipex-* conservando rutas e historial (adopt <carpeta> --dry-run; adopt --undo <registro>)",
  role: "role assert: verifica la lectura de vuelta del rol de la sesión",
  "release-check": "reporte de las puertas de release (scripts, no publicado)",
  migrate: "migra el diseño del estado (--dry-run primero)",
  pause: "pausa las reglas de AIPEx (resume lo deshace)",
  catalog: "catálogo de modelos", spend: "registro de gastos", value: "registro de valor neto", learn: "pisos aprendidos", cortex: "worker de razonamiento pesado",
  handoff: "traspaso de liderazgo", hints: "pistas de Agentistics on|off", agentistics: "adaptador de Agentistics", runtime: "limpieza del runtime (gc)",
  "sync-upstream": "archivos de política upstream propuestos", package: "construye paquetes de marketplace: gemini|cursor|copilot|all",
};
const HELP_TEXT = {
  en: { usage: "usage: aipex [--lang en|es|pt] <command> [options]",
    tail: "Run `aipex <command>` alone for that command's usage. Flag --lang may come before or after the command. --workspace <dir> is accepted only by adjust, config, migrate, status and sync-upstream; the other commands read the AIPEX_WORKSPACE environment variable or search up from the current folder.",
    noPath: "No `aipex` on your PATH? Run it as:  ", alias: "or add to your shell profile:       " },
  pt: { usage: "uso: aipex [--lang en|es|pt] <comando> [opções]",
    tail: "Rode `aipex <comando>` sozinho para ver o uso dele. A flag --lang pode vir antes ou depois do comando. --workspace <pasta> só é aceita por adjust, config, migrate, status e sync-upstream; os outros comandos leem a variável de ambiente AIPEX_WORKSPACE ou procuram a partir da pasta atual.",
    noPath: "Sem `aipex` no seu PATH? Rode assim:  ", alias: "ou ponha no seu perfil do shell:      " },
  es: { usage: "uso: aipex [--lang en|es|pt] <comando> [opciones]",
    tail: "Ejecuta `aipex <comando>` solo para ver su uso. La flag --lang puede ir antes o después del comando. --workspace <carpeta> solo la aceptan adjust, config, migrate, status y sync-upstream; los demás comandos leen la variable de entorno AIPEX_WORKSPACE o buscan desde la carpeta actual.",
    noPath: "¿No tienes `aipex` en el PATH? Ejecútalo así:  ", alias: "o añade a tu perfil de shell:         " },
};
export const helpText = (l = "en") => {
  const h = HELP_TEXT[l] || HELP_TEXT.en;
  const names = l === "pt" ? COMMANDS_PT : l === "es" ? COMMANDS_ES : {};
  return [h.usage, "", ...Object.entries(COMMANDS).map(([k, v]) => `  ${k.padEnd(14)} ${names[k] || v}`), "", h.tail, "", h.noPath + "node \"" + path.join(MOD_DIR, "install.mjs") + "\" <" + (l === "en" ? "command" : "comando") + ">", h.alias + "alias aipex='node \"" + path.join(MOD_DIR, "install.mjs") + "\"'"].join("\n");
};
const U = {
  en: { twice: "--workspace given more than once: give it once", install: "unknown command: install. Installing is the default: run `aipex` with no command (aipex --workspace <dir> --harness claude).",
    unknown: (c, near) => `unknown command: ${c}.${near.length ? ` Did you mean: ${near.join(", ")}?` : ""} Run \`aipex --help\` for the list.`,
    role: "usage: aipex role assert --want leader|manager|worker [--json] < readback.json", gc: "usage: aipex runtime gc [options]" },
  pt: { twice: "--workspace informado mais de uma vez: informe uma só vez", install: "comando desconhecido: install. Instalar é o padrão: rode `aipex` sem comando (aipex --workspace <pasta> --harness claude).",
    unknown: (c, near) => `comando desconhecido: ${c}.${near.length ? ` Quis dizer: ${near.join(", ")}?` : ""} Rode \`aipex --help\` para ver a lista.`,
    role: "uso: aipex role assert --want leader|manager|worker [--json] < readback.json", gc: "uso: aipex runtime gc [opções]" },
  es: { twice: "--workspace indicado más de una vez: indícalo una sola vez", install: "comando desconocido: install. Instalar es lo predeterminado: ejecuta `aipex` sin comando (aipex --workspace <carpeta> --harness claude).",
    unknown: (c, near) => `comando desconocido: ${c}.${near.length ? ` ¿Quisiste decir: ${near.join(", ")}?` : ""} Ejecuta \`aipex --help\` para ver la lista.`,
    role: "uso: aipex role assert --want leader|manager|worker [--json] < readback.json", gc: "uso: aipex runtime gc [opciones]" },
};
const argLang = (argv) => pickLang(argv.includes("--lang") ? argv[argv.indexOf("--lang") + 1] : undefined);
/** 037 R4: `--lang pt status` works like `status --lang pt`. */
export function hoistGlobals(argv) {
  let i = 0;
  while (["--lang", "--workspace"].includes(argv[i]) && argv[i + 1] !== undefined) i += 2;
  // 041 R9: the flags go after the whole command path, so `--lang pt adjust list` is `adjust list --lang pt`.
  return i && argv[i] && (Object.hasOwn(COMMANDS, argv[i]) || !argv[i].startsWith("-") || argv[i] === "--help" || argv[i] === "-h" || argv[i] === "--version") ? [...argv.slice(i), ...argv.slice(0, i)] : argv;
}

export function run(argv, log = console.log) {
  argv = hoistGlobals(argv);
  if (argv[0] === "--help" || argv[0] === "-h" || argv[0] === "help") { log(helpText(argLang(argv))); return 0; }
  // QA-UX-r2 N4: the check and the parsers must read the same value, so a repeated --workspace is refused
  if (Object.hasOwn(COMMANDS, argv[0]) && argv.filter((x) => x === "--workspace").length > 1) throw new UsageError(U[argLang(argv)].twice);
  const wi = argv.indexOf("--workspace"); // 038 R7: a --workspace folder that does not exist is a usage error for every command
  if (wi >= 0 && argv[wi + 1] !== undefined && Object.hasOwn(COMMANDS, argv[0]) && !fs.existsSync(path.resolve(argv[wi + 1])))
    throw new UsageError(`${T[argLang(argv)].noWs}: ${path.resolve(argv[wi + 1])}`);
  if (argv[0] === "--version" || argv[0] === "version") {
    const l = argLang(argv);
    const v = versionReport(l);
    if (argv.includes("--json")) log(JSON.stringify({ ok: true, command: "version", schemaVersion: 1, data: v.data, warnings: [], errors: [], needsApproval: null }, null, 2));
    else for (const x of v.lines) log(x);
    return 0;
  }
  if (argv[0] === "release-check") return releaseCheckCli(argv.slice(1), { log });
  if (argv[0] === "role" && argv[1] !== "assert") { console.error(U[argLang(argv)].role); return 2; }
  if (argv[0] === "adopt") return adoptCli(argv.slice(1), { log });
  if (argv[0] === "migrate") return migrateCli(argv.slice(1), { log });
  if (argv[0] === "config") return configCli(argv.slice(1), { log });
  if (MANAGE.includes(argv[0])) return manageCli(argv, { log });
  if (argv[0] === "limits") return limitsCli(argv.slice(1), { log });
  if (argv[0] === "doctor") return doctorCli(argv.slice(1), { log });
  if (argv[0] === "runtime") {
    if (argv[1] === "gc") return runtimeGcCli(argv.slice(2), { log });
    if (argv.includes("--json")) log(JSON.stringify({ ok: false, command: "runtime", schemaVersion: 1, data: null, warnings: [], errors: [{ id: "USAGE", message_en: U.en.gc, message_pt: U.pt.gc, message_es: U.es.gc }], needsApproval: null }, null, 2));
    else console.error(U[argLang(argv)].gc);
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
  if (argv[0] === "git") return gitCli(argv.slice(1), { log });
  if (argv[0] && !argv[0].startsWith("-")) {
    if (argv[0] === "install") throw new UsageError(U[argLang(argv)].install);
    const near = Object.keys(COMMANDS).filter((c) => c !== "install" && (lev(c, argv[0]) <= 2 || c.startsWith(argv[0])));
    throw new UsageError(U[argLang(argv)].unknown(argv[0], near));
  }
  const base = T[pickLang(argv.includes("--lang") ? argv[argv.indexOf("--lang") + 1] : undefined)];
  const o = parseArgs(argv, base);
  const msg = o.dry ? { ...base, wrote: base.wouldWrote, removed: base.wouldRemoved, deleted: base.wouldDeleted, runtime: base.wouldRuntime } : base;
  const opts = { ...o, log, touched: [], code: 0 };
  const ws = o.workspace;
  if (o.harness.includes("auto")) {
    const found = detectHarnesses(ws);
    if (!found.length && o.harness.every((h) => h === "auto")) throw new UsageError(msg.noHarness);
    for (const f of found) log(`${msg.autoPick} ${f.harness} (${f.why})`);
    o.harness = opts.harness = [...new Set(o.harness.flatMap((h) => (h === "auto" ? found.map((f) => f.harness) : [h])))];
  }
  if (o.rollback) return rollback(ws, opts, msg);
  if (o.ref) { const code = installFromRef(argv, o, msg, log); if (code !== null) return code; }
  const bk = !o.dry && !o.uninstall ? backupFirst(opts, msg, ws) : null;
  if (!fs.existsSync(aipeDir(ws))) log(msg.noAipe);
  // Check the whole native plan of every chosen harness first: a collision, a symlink or an edited file is refused before anything (Markdown block included) is written or removed.
  for (const h of o.harness) if (NATIVE_HARNESSES.includes(h)) applyNative(h, ws, opts, msg, { check: true });
  for (const h of o.harness) {
    const a = Object.hasOwn(ADAPTERS, h) ? ADAPTERS[h] : null;
    if (!a) log(`${msg.unknownHarness}: ${h}`);
    else {
      INSTALLERS[a.install.kind](a.install, ws, opts, msg);
      if (NATIVE_HARNESSES.includes(h)) applyNative(h, ws, opts, msg);
    }
    if (ALPHA_HARNESSES.includes(h)) log(`${h}: ${msg.alpha}`);
  }
  if (fs.existsSync(ws)) {
    if (!o.uninstall) {
      installRuntime(opts, msg);
      if (!o.dry) {
        recordInstallPin(ws, version());
        recordInstalled(o.harness.filter((h) => Object.hasOwn(ADAPTERS, h)), { explicit: argv.includes("--harness") }); // 038 R10
      }
    }
    if (o.uninstall) { const others = othersInstalled(ws, o.harness); opts.keepShared = o.keepSharedFlag || others; opts.keptByFlag = o.keepSharedFlag && !others; }
    if (o.uninstall && !o.dry) recordInstalled(o.harness, { remove: true });
    if (!opts.keepShared) applyGitHook(ws, opts, msg);
    applyConfig(ws, opts, msg);
    if (o.uninstall) uninstallState(ws, opts, msg);
    else applyLayout(ws, opts, msg);
  }
  if (o.install || (o.uninstall && !(opts.keepShared || o.keepSharedFlag))) applyShim(opts, msg);
  backupSettle(bk, opts, msg, ws);
  if (!o.dry && !o.uninstall && /^aipe-/.test(path.basename(ws)) && !fs.lstatSync(ws).isSymbolicLink()) log(adoptText("HINT", pickLang(o.lang), { dir: ws }));
  log(opts.failed ? msg.doneFailed : opts.pending ? msg.donePending : msg.done);
  return opts.code;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  try {
    process.exitCode = run(process.argv.slice(2)) || 0;
  } catch (e) {
    if (!(e instanceof UsageError) && !(e instanceof InstallError)) throw e;
    console.error(`aipex: ${e.message}`);
    process.exit(e.code);
  }
}
