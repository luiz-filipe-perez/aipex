// `aipex report draft|list|show|send` (Spec 034). Drafts live in `<ws>/.aipex/reports/`; nothing is ever sent:
// `send` only prints the redacted text and the suggested `gh issue create` command.
import fs from 'node:fs';
import path from 'node:path';
import { findWorkspace } from './lib/common-workspace.mjs';
import { wsPath, stateDir } from './lib/paths.mjs';
import { writeGuarded } from './lib/safe-fs.mjs';
import { loadEffectiveConfig } from './lib/config-core.mjs';
import { makeReport, redact } from './lib/report-core.mjs';

const USAGE = [
  'usage: aipex report draft --class hard|flow|friction --confidence certain|likely|suspected [--code C] [--command CMD] [--summary S] [--output O] [--kind bug|enhancement] [--json]',
  '       aipex report list [--json]',
  '       aipex report show <id>',
  '       aipex report send <id>   (prints the redacted text, the gh command and a prefilled issue link; sends nothing)',
].join('\n');
const FLAGS = { kind: 'kind', class: 'cls', confidence: 'confidence', code: 'code', command: 'command', summary: 'summary', output: 'output' };
const ID = /^[0-9a-f]{12}$/;

const REPO = JSON.parse(fs.readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url), 'utf8')).repository;
// 034 §3 R4: informative owner notice for the Agentistics adapter (the model calls agentistics_session_notify with it).
// Only the id, class and a command; never the report body. It is not a question and never blocks.
const notice = (r, env) => env.AGENTOP_MANAGED_ID
  ? `AIPEx drafted a ${r.kind || 'bug'} report ${r.id} (${r.cls}); nothing was sent. Read it with: aipex report show ${r.id}` : null;
// Prefilled GitHub issue link: opening it sends nothing; the owner presses submit. Body capped to keep the URL usable.
const issueLink = (r, title, body) => `${REPO}/issues/new?labels=${r.kind === 'enhancement' ? 'enhancement' : 'bug'}&title=${encodeURIComponent(title)}&body=${encodeURIComponent(body.slice(0, 4000))}`;

const md = (r) => [
  `# [${r.cls}] ${r.code || 'AIPEx problem'}`, '',
  `Confidence: ${r.confidence}. Env: ${Object.values(r.env).filter(Boolean).join(', ') || 'n/a'}`,
  '', r.summary, '', ...(r.command ? ['Command: `' + r.command + '`', ''] : []),
  ...(r.output ? ['```', r.output, '```'] : []),
].join('\n').trim() + '\n';

export function cli(argv, { log = console.log, err = console.error, env = process.env } = {}) {
  const [sub, ...rest] = argv;
  const json = rest.includes('--json');
  const ws = findWorkspace(env);
  if (!['draft', 'list', 'show', 'send'].includes(sub)) { err(USAGE); return 2; }
  if (!ws) { err('report: no AIPe workspace found'); return 3; }
  const dir = wsPath(ws, 'reports');
  const roots = [stateDir(ws)];
  const read = (id) => { try { return JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8')); } catch { return null; } };

  if (sub === 'draft') {
    const cfg = loadEffectiveConfig({ workspace: ws, env });
    if (cfg.ok && cfg.effective.reports.enabled === false) { err('report: reports.enabled is false'); return 4; }
    const input = {};
    for (let i = 0; i < rest.length; i++) {
      const k = FLAGS[rest[i].replace(/^--/, '')];
      if (rest[i].startsWith('--') && k && rest[i + 1] !== undefined) input[k] = rest[++i];
      else if (rest[i] !== '--json') { err(USAGE); return 2; }
    }
    let r;
    try { r = makeReport(input); } catch (e) { err(`report: ${e.message}`); return 2; }
    const old = read(r.id);
    if (old) { log(json ? JSON.stringify({ ...old, duplicate: true }) : `report ${r.id} already drafted`); return 0; }
    writeGuarded(path.join(dir, `${r.id}.json`), `${JSON.stringify(r, null, 2)}\n`, roots);
    writeGuarded(path.join(dir, `${r.id}.md`), md(r), roots);
    const n = r.askToSend ? notice(r, env) : null;
    log(json ? JSON.stringify({ ...r, notice: n }) : `${n ? `notice: ${n}\n` : ''}report ${r.id} drafted${r.askToSend ? '; ask the owner once whether to send it (aipex report send)' : '; stays a draft'}`);
    return 0;
  }

  if (sub === 'list') {
    let names = [];
    try { names = fs.readdirSync(dir).filter((f) => ID.test(f.replace(/\.json$/, '')) && f.endsWith('.json')); } catch { /* none yet */ }
    const all = names.map((f) => read(f.slice(0, -5))).filter(Boolean);
    log(json ? JSON.stringify(all) : all.map((r) => `${r.id}  ${r.cls}  ${r.confidence}  ${r.code}`).join('\n') || 'no reports');
    return 0;
  }

  const id = rest.find((a) => !a.startsWith('--'));
  const r = id && ID.test(id) ? read(id) : null;
  if (!r) { err('report: unknown report id'); return 3; }
  const text = redact(md(r)); // redact again: the file may have been edited by hand
  if (sub === 'show') { log(text.trimEnd()); return 0; }
  writeGuarded(path.join(dir, `${r.id}.md`), text, roots); // the file --body-file points at is the text shown
  const title = redact(`[${r.cls}] ${r.code || r.summary.slice(0, 60)}`).replace(/["$`\\]/g, '');
  const n = notice(r, env);
  log(`${text.trimEnd()}\n\n# Not sent. The owner reads the text above and, with a yes, runs:\ngh issue create --label ${r.kind === 'enhancement' ? 'enhancement' : 'bug'} --title "${title}" --body-file ${path.relative(ws, path.join(dir, `${r.id}.md`))}\n# Without gh: open this prefilled link (nothing is sent until the owner submits):\n${issueLink(r, title, text)}${n ? `\n# Agentistics notice (informative): ${n}` : ''}`);
  return 0;
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) process.exit(cli(process.argv.slice(2)));
