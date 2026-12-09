// `aipex config show --effective [--json] [--workspace <dir>] [--lang en|es|pt]` (Spec 012 §1.4, §2; Spec 016 §3.1).
import path from 'node:path';
import { LANGS } from './lib/common-i18n.mjs';
import { loadEffectiveConfig } from './lib/config-core.mjs';
import { messages } from './lib/config-i18n.mjs';
import { findWorkspace } from './lib/common-workspace.mjs';
import { lang as envLang } from './lib/common-i18n.mjs';
import { cli as manageCli } from './config-cmd.mjs';

const USAGE = 'usage: aipex config set <key> <value> | aipex config show --effective [--source] [--json] [--workspace <dir>] [--lang en|es|pt]';

function flat(v, prefix, out) {
  if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) {
    for (const [k, x] of Object.entries(v)) flat(x, prefix ? `${prefix}.${k}` : k, out);
  } else out.push([prefix, v]);
  return out;
}

export function cli(argv, { log = console.log, err = console.error, env = process.env, ...io } = {}) {
  const o = { effective: false, json: false, workspace: null, lang: null };
  const [sub, ...rest] = argv;
  if (['set', 'get', 'unset', 'validate', 'migrate'].includes(sub)) return manageCli(['config', ...argv], { log, err, env, ...io });
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--effective') o.effective = true;
    else if (a === '--json') o.json = true;
    else if (a === '--source') o.source = true;
    else if ((a === '--workspace' || a === '--lang') && rest[i + 1] !== undefined) o[a.slice(2)] = rest[++i];
    else { err(USAGE); return 2; }
  }
  if (sub !== 'show' || !o.effective || (o.lang && !LANGS.includes(o.lang))) { err(USAGE); return 2; }
  const lang = o.lang || envLang(env);
  const workspace = o.workspace ? path.resolve(o.workspace) : findWorkspace(env);
  const r = loadEffectiveConfig({ workspace, env });
  const warnings = r.warnings.map((w) => ({ ...w, message: messages(w.id, w.key)[`message_${lang}`] }));
  if (o.json) {
    log(JSON.stringify({
      ok: r.ok, command: 'config show', data: r.ok ? r.effective : null, warnings, errors: r.errors,
      needsApproval: null, schemaVersion: 1,
    }, null, 2));
    return r.ok ? 0 : 3;
  }
  if (!r.ok) {
    for (const e of r.errors) err(`${e.id}: ${e[`message_${lang}`]}`);
    return 3;
  }
  const e = r.effective;
  let first = 0;
  for (const section of ['policy', 'limits', 'agentistics', 'hints']) {
    log(`${first++ ? '\n' : ''}[${section}]`); // 041 R7: one heading per section
    for (const [k, v] of flat(e[section], section, [])) {
      const p = e.provenance[k];
      const extra = o.source && p ? `${p.file ? `  ${p.file}` : ''}${p.overrode.length ? `  overrides: ${p.overrode.map((x) => `${x.layer}=${JSON.stringify(x.value)}`).join(', ')}` : ''}${p.ignored.length ? '  (workspace ignored: looser than user)' : ''}` : '';
      log(`${k}  ${JSON.stringify(v)}  ${p ? p.layer + (p.env ? ` (${p.env})` : p.overrideId ? ` (override ${p.overrideId})` : '') : 'default'}${extra}`);
    }
  }
  if (e.accounts.length) log('\n[accounts]');
  for (const a of e.accounts) log(`account ${a.label} (${a.harness})  ${a.billing}  capacity ${a.capacity.units} (${a.capacity.source})`);
  for (const w of warnings) err(`${w.id}: ${w.message}`);
  return 0;
}
