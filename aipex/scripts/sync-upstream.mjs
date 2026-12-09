// `aipex sync-upstream` (Spec 026): renders proposed model/execution policy YAML files and unified diff.
// Read-only over `.aipe/`; writes only under `<ws>/.aipex/upstream/`.
import fs from 'node:fs';
import { LANGS } from './lib/common-i18n.mjs';
import path from 'node:path';
import { findWorkspace } from './lib/common-workspace.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';
import { aipeDir, stateDir, wsPath, upstreamDir, wsDisplay, assertWritable, inside } from './lib/paths.mjs';
import { writeGuarded } from './lib/safe-fs.mjs';
import { loadEffectiveConfig, loadProposalConfig, nowMs } from './lib/config-core.mjs';
import { messages, syncText } from './lib/config-i18n.mjs';
import { loadCatalog } from './lib/catalog.mjs';
import { renderUpstreamProposals, unifiedDiff } from './lib/upstream-render.mjs';
import { requireLayout1 } from './migrate.mjs';

// Upstream policy files are small YAML; the LCS diff is O(n*m), so refuse anything bigger (N8).
const MAX_UPSTREAM_BYTES = 1024 * 1024;
const USAGE = 'usage: aipex sync-upstream [--workspace <dir>] [--include-user] [--dry-run] [--json] [--lang en|es|pt]';
const MODEL_FILE = 'model-policy.yaml';
const EXEC_FILE = 'execution-policy.yaml';

class Exit extends Error { constructor(code, id, extra = {}) { super(id); this.code = code; this.id = id; this.extra = extra; } }

function parseArgs(argv) {
  const o = { workspace: null, includeUser: false, dryRun: false, json: false, lang: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--include-user') o.includeUser = true;
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--json') o.json = true;
    else if (a === '--workspace' && argv[i + 1] !== undefined) o.workspace = path.resolve(argv[++i]);
    else if (a === '--lang' && argv[i + 1] !== undefined) o.lang = argv[++i];
    else throw new Exit(2, 'USAGE');
  }
  if (o.lang && !LANGS.includes(o.lang)) throw new Exit(2, 'USAGE');
  return o;
}

function readUpstreamFile(ws, realWs, fileName) {
  const upDir = aipeDir(ws);
  if (!fs.existsSync(upDir)) return { status: 'absent', content: null };
  let realUp;
  try {
    realUp = fs.realpathSync(upDir);
    if (!inside(realUp, realWs) || !fs.statSync(realUp).isDirectory()) throw new Error('escape');
  } catch {
    throw new Exit(3, 'UPSTREAM_UNREADABLE');
  }
  const filePath = path.join(upDir, fileName);
  // Check every existing ancestor up to realWs stays inside realWs
  let cur = filePath;
  while (cur && cur !== ws && cur !== path.dirname(cur)) {
    if (fs.existsSync(cur)) {
      let r;
      try { r = fs.realpathSync(cur); } catch { throw new Exit(3, 'UPSTREAM_UNREADABLE'); }
      if (!inside(r, realWs)) throw new Exit(3, 'UPSTREAM_UNREADABLE');
    }
    cur = path.dirname(cur);
  }
  if (!fs.existsSync(filePath)) return { status: 'absent', content: null };
  try {
    const realFile = fs.realpathSync(filePath);
    if (!inside(realFile, realWs)) throw new Error('escape');
    const st = fs.statSync(realFile);
    if (!st.isFile() || st.size > MAX_UPSTREAM_BYTES) throw new Error('not a file or too large');
    return { status: 'present', content: fs.readFileSync(realFile, 'utf8') };
  } catch {
    throw new Exit(3, 'UPSTREAM_UNREADABLE');
  }
}

function writeIfChanged(target, content, roots, dryRun) {
  let prev = null;
  try { prev = fs.readFileSync(target, 'utf8'); } catch {}
  const changed = prev !== content;
  if (dryRun || !changed) return { written: false, changed };
  writeGuarded(target, content, roots);
  return { written: true, changed: true };
}

export function cli(argv, { log = console.log, err = console.error, env = process.env } = {}) {
  const json = argv.includes('--json');
  const emit = (ok, data, warnings, errors) => log(JSON.stringify({ ok, command: 'sync-upstream', schemaVersion: 1, data, warnings, errors, needsApproval: null }, null, 2));
  let lang = envLang(env);

  try {
    const o = parseArgs(argv);
    if (o.lang) lang = o.lang;
    const ws = o.workspace || findWorkspace(env);
    if (!ws) throw new Exit(2, 'USAGE', { detail: '--workspace' });
    if (!fs.existsSync(stateDir(ws))) throw new Exit(2, 'NO_STATE_DIR');
    try { requireLayout1(wsPath(ws, 'layout')); } catch (e) { throw new Exit(e.code === 3 ? 3 : 8, e.code === 3 ? 'LAYOUT_NEWER' : 'LAYOUT_OLD'); }

    const nowIso = new Date(nowMs(undefined, env)).toISOString();
    const eff = loadEffectiveConfig({ workspace: ws, env, now: nowIso });
    if (!eff.ok) {
      const errors = eff.errors.map((e) => ({ id: e.id, key: e.key, ...messages(e.id, e.key) }));
      if (json) emit(false, null, [], errors); else for (const e of errors) err(`${e.id}: ${e[`message_${lang}`]}`);
      return 3;
    }
    const prop = loadProposalConfig({ workspace: ws, env, includeUser: o.includeUser });
    if (!prop.ok) {
      const errors = prop.errors.map((e) => ({ id: e.id, key: e.key, ...messages(e.id, e.key) }));
      if (json) emit(false, null, [], errors); else for (const e of errors) err(`${e.id}: ${e[`message_${lang}`]}`);
      return 3;
    }
    const cat = loadCatalog({ env });
    if (!cat.ok) {
      const errors = cat.errors.map((e) => ({ id: e.id, ...messages(e.id, e.at) }));
      if (json) emit(false, null, [], errors); else for (const e of errors) err(`${e.id}: ${e[`message_${lang}`]}`);
      return 3;
    }

    const realWs = fs.realpathSync(ws);
    const upModel = readUpstreamFile(ws, realWs, MODEL_FILE);
    const upExec = readUpstreamFile(ws, realWs, EXEC_FILE);

    const rendered = renderUpstreamProposals(prop.proposal, cat.catalog);
    const dModel = unifiedDiff(upModel.content, rendered.model.yaml, MODEL_FILE);
    const dExec = unifiedDiff(upExec.content, rendered.execution.yaml, EXEC_FILE);
    const combinedDiff = dModel.diff + dExec.diff;

    const upOutDir = upstreamDir(ws);
    const roots = [stateDir(ws)];
    const modelTarget = path.join(upOutDir, 'model-policy.proposed.yaml');
    const execTarget = path.join(upOutDir, 'execution-policy.proposed.yaml');
    const diffTarget = path.join(upOutDir, 'sync.diff');

    if (!o.dryRun) {
      try {
        assertWritable(modelTarget, { roots, env });
        assertWritable(execTarget, { roots, env });
        assertWritable(diffTarget, { roots, env });
      } catch (e) {
        throw new Exit(7, e.code || 'WRITE_REFUSED');
      }
    }

    const wModel = writeIfChanged(modelTarget, rendered.model.yaml, roots, o.dryRun);
    const wExec = writeIfChanged(execTarget, rendered.execution.yaml, roots, o.dryRun);
    writeIfChanged(diffTarget, combinedDiff, roots, o.dryRun);

    const anyAbsent = upModel.status === 'absent' || upExec.status === 'absent';
    const inSync = upModel.status === 'present' && upExec.status === 'present' && combinedDiff === '';
    const relDir = wsDisplay('upstream');
    const files = [
      { name: 'model-policy', proposed: `${relDir}/model-policy.proposed.yaml`, upstream: upModel.status, written: wModel.written, changed: wModel.changed, diffLines: dModel.diffLines },
      { name: 'execution-policy', proposed: `${relDir}/execution-policy.proposed.yaml`, upstream: upExec.status, written: wExec.written, changed: wExec.changed, diffLines: dExec.diffLines },
    ];
    const data = { inputs: rendered.inputs, dryRun: o.dryRun, files, diff: `${relDir}/sync.diff`, inSync };
    const warnings = anyAbsent ? [{ id: 'UPSTREAM_ABSENT', message: messages('UPSTREAM_ABSENT')[`message_${lang}`] }] : [];

    if (json) emit(true, data, warnings, []);
    else {
      for (const f of files) {
        const verb = syncText(o.dryRun ? 'SY_WOULD' : f.written ? 'SY_WRITTEN' : 'SY_UNCHANGED', lang);
        log(`${f.name}: ${verb} (${f.proposed})`);
      }
      const totalDiff = dModel.diffLines + dExec.diffLines;
      const diffMsg = anyAbsent && upModel.status === 'absent' && upExec.status === 'absent'
        ? syncText('SY_ABSENT', lang)
        : totalDiff === 0 ? syncText('SY_NODIFF', lang)
          : syncText('SY_CHANGED', lang, { n: totalDiff });
      log(`diff: ${diffMsg} (${data.diff})`);
      if (o.dryRun && combinedDiff) log(combinedDiff);
    }
    return 0;
  } catch (e) {
    if (!(e instanceof Exit)) throw e;
    const msg = e.id === 'USAGE' ? { message_en: USAGE, message_pt: USAGE, message_es: USAGE } : messages(e.id, e.extra.detail || '');
    const error = { id: e.id, key: e.extra.detail || '', ...msg, hint: '' };
    if (json) emit(false, null, [], [error]);
    else err(e.id === 'USAGE' ? USAGE : `${e.id}: ${error[`message_${lang}`]}`);
    return e.code;
  }
}
