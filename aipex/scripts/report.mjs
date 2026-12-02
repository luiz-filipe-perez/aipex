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

// Repository for the prefilled link: read at send time, tolerant of a missing/odd plugin.json (034 N4).
const repoUrl = () => {
  try {
    const r = JSON.parse(fs.readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url), 'utf8')).repository;
    const u = typeof r === 'string' ? r : r && r.url;
    return typeof u === 'string' && /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+$/.test(u.replace(/\.git$/, '')) ? u.replace(/\.git$/, '') : null;
  } catch { return null; }
};
// 034 §3 R4: informative owner notice for the Agentistics adapter (the model calls agentistics_session_notify with it).
// Only the validated id plus whitelisted class and kind; never the report body or raw JSON fields. Never a question.
const CLS = new Set(['hard', 'flow', 'friction']);
const notice = (r, id, env) => env.AGENTOP_MANAGED_ID
  ? `AIPEx drafted ${r.kind === 'enhancement' ? 'an enhancement' : 'a bug'} report ${id} (${CLS.has(r.cls) ? r.cls : '?'}); nothing was sent. Read it with: aipex report show ${id}` : null;
// Prefilled GitHub issue link: opening it sends nothing; the owner presses submit. The whole URL is capped (~7 KB, the
// limit browsers and GitHub honour); cuts are by code point on well-formed text. Any failure omits only the link.
const URL_MAX = 7000;
const wellFormed = (s) => String(s).replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD'); // toWellFormed needs Node 20
const cut = (s, n) => Array.from(wellFormed(s)).slice(0, n).join('');
export function issueLink(r, title, body) {
  try {
    const repo = repoUrl();
    if (!repo) return null;
    const head = `${repo}/issues/new?labels=${r.kind === 'enhancement' ? 'enhancement' : 'bug'}&title=${encodeURIComponent(cut(title, 120))}&body=`;
    let n = 4000, b;
    do { b = encodeURIComponent(cut(body, n)); n = Math.floor(n * 0.8); } while (head.length + b.length > URL_MAX && n > 0);
    return head.length + b.length > URL_MAX ? null : head + b;
  } catch { return null; }
}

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
    try { r = makeReport(input); } catch (e) { err(`report: ${e.message}\n${USAGE}`); return 2; }
    const old = read(r.id);
    if (old) { log(json ? JSON.stringify({ ...old, duplicate: true }) : `report ${r.id} already drafted`); return 0; }
    writeGuarded(path.join(dir, `${r.id}.json`), `${JSON.stringify(r, null, 2)}\n`, roots);
    writeGuarded(path.join(dir, `${r.id}.md`), md(r), roots);
    const n = r.askToSend ? notice(r, r.id, env) : null;
    log(json ? JSON.stringify({ ...r, notice: n }) : `${n ? `notice: ${n}\n` : ''}report ${r.id} drafted${r.askToSend ? '; ask the owner once whether to send it (aipex report send)' : '; stays a draft'}`);
    return 0;
  }

  if (sub === 'list') {
    let names = [];
    try { names = fs.readdirSync(dir).filter((f) => ID.test(f.replace(/\.json$/, '')) && f.endsWith('.json')); } catch { /* none yet */ }
    const all = names.map((f) => read(f.slice(0, -5))).filter(Boolean);
    log(json ? JSON.stringify(all) : all.map((r) => `${r.id}  ${r.cls}  ${r.confidence}  ${r.code || r.summary || ''}`.trimEnd()).join('\n') || 'No reports yet. Draft one: aipex report draft --class friction --confidence likely --summary "..."');
    return 0;
  }

  const id = rest.find((a) => !a.startsWith('--'));
  const r = id && ID.test(id) ? read(id) : null;
  if (!id) { err(`report: ${sub} needs a report id\n${USAGE}`); return 2; }
  if (!r) { err('report: unknown report id'); return 3; }
  const text = redact(md(r)); // redact again: the file may have been edited by hand
  if (sub === 'show') { log(text.trimEnd()); return 0; }
  writeGuarded(path.join(dir, `${r.id}.md`), text, roots); // the file --body-file points at is the text shown
  const title = redact(`[${r.cls}] ${r.code || r.summary.slice(0, 60)}`).replace(/["$`\\!]/g, '').replace(/\s+/g, ' ');
  const n = notice(r, id, env);
  const link = issueLink(r, title, text);
  log(`${text.trimEnd()}\n\n# Not sent. The owner reads the text above and, with a yes, runs:\ngh issue create --label ${r.kind === 'enhancement' ? 'enhancement' : 'bug'} --title "${title}" --body-file ${path.relative(ws, path.join(dir, `${r.id}.md`))}${link ? `\n# Without gh: open this prefilled link (nothing is sent until the owner submits):\n${link}` : ''}${n ? `\n# Agentistics notice (informative): ${n}` : ''}`);
  return 0;
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) process.exit(cli(process.argv.slice(2)));
