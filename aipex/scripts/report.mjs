// `aipex report draft|list|show|send` (Spec 034). Drafts live in `<ws>/.aipex/reports/`; nothing is ever sent:
// `send` only prints the redacted text and the suggested `gh issue create` command.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { findWorkspace } from './lib/common-workspace.mjs';
import { wsPath, stateDir } from './lib/paths.mjs';
import { writeGuarded, openTerminal, readRegularIn } from './lib/safe-fs.mjs';
import { issueApproval, consumeApproval } from './lib/approvals.mjs';
import { APPROVAL_STORE_EN, APPROVAL_STORE_PT } from './lib/common-i18n.mjs';
import { loadEffectiveConfig } from './lib/config-core.mjs';
import { makeReport, redact } from './lib/report-core.mjs';

const USAGE = [
  'usage: aipex report draft --class hard|flow|friction --confidence certain|likely|suspected [--code C] [--command CMD] [--summary S] [--output O] [--kind bug|enhancement] [--json]',
  '       aipex report list [--json]',
  '       aipex report show <id>',
  '       aipex report send <id>   (prints the redacted text, the gh command and a prefilled issue link; sends nothing)',
  '       aipex report send <id> --issue   (opens an issue in the fork with gh, only after you read the text and approve it at a terminal; spec 034 §7)',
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
export function issueLink(r, title, body, repoOverride) {
  try {
    const repo = repoOverride || repoUrl();
    if (!repo) return null;
    const head = `${repo}/issues/new?labels=${r.kind === 'enhancement' ? 'enhancement' : 'bug'}&title=${encodeURIComponent(cut(title, 120))}&body=`;
    let n = 4000, b;
    do { b = encodeURIComponent(cut(body, n)); n = Math.floor(n * 0.8); } while (head.length + b.length > URL_MAX && n > 0);
    return head.length + b.length > URL_MAX ? null : head + b;
  } catch { return null; }
}

const md = (r) => [
  `# [${r.cls}] ${r.code || 'AIPEx problem'}`, '',
  `Confidence: ${r.confidence}. Env: ${Object.values(r.env || {}).filter(Boolean).join(', ') || 'n/a'}`,
  '', r.summary, '', ...(r.command ? ['Command: `' + r.command + '`', ''] : []),
  ...(r.output ? ['```', r.output, '```'] : []),
].join('\n').trim() + '\n';

// ---- spec 034 §7: `send --issue`. The only path that leaves the machine; gated by a human yes, redaction and a suspicious check.
export const ISSUE_REPO = 'luiz-filipe-perez/aipex-fork';
// Section headings of .github/ISSUE_TEMPLATE/{bug_report,feature_request}.md (a test compares them with the files).
export const SECTIONS = { bug: ['What happened', 'Expected behavior', 'Steps to reproduce', 'Command output', 'Environment', 'Additional context'], enhancement: ['Problem', 'Proposed solution', 'Alternatives considered', 'Additional context'] };
const NP = 'Not provided.';
const version = () => { try { return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version; } catch { return 'unknown'; } };
// User text in the body: no pings, no HTML, no issue links, no early fence close.
const safeText = (t, code = false) => code ? String(t ?? '').replace(/(`|~){3,}/g, (m) => m[0] + ' ' + m[0] + ' ' + m[0]) : String(t ?? '').replace(/&/g, '&amp;').replace(/#(?=\d)/g, '&#35;').replace(/@/g, '&#64;').replace(/</g, '&lt;').replace(/(`|~){3,}/g, (m) => m[0] + ' ' + m[0] + ' ' + m[0]);
const SUSPICIOUS = [/\/home\//i, /\/Users\//i, /[A-Za-z]:[\\/]Users/i, /\\\\wsl/i, /\/root\b/, /(?<![\w.])~\//, /[\w.+-]+@[\w-]+\.[\w.-]+/, /\w+:\/\/[^\s/@]+:[^\s/@]*@/, /[A-Za-z0-9]{32,}/, /(?=[A-Za-z0-9_+\/-]*\d)(?=[A-Za-z0-9_+\/-]*[A-Za-z])[A-Za-z0-9_+\/-]{32,}/];
const URL_CRED = /\w+:\/\/[^\s/@]+:[^\s/@]*@/;
// QA-REPORT-ISSUE B1: every check also runs on a normalised and a URL-decoded form (one and two passes), so zero-width
// characters, fullwidth slashes, common look-alike letters and %XX escapes cannot hide a secret. Known limit (spec 034 §7):
// a short secret with no hint word and an arbitrary public hostname cannot be told from prose; the owner reads the text.
const norm = (s) => String(s).normalize('NFKC').replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]|[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
const dec = (s) => s.replace(/(?:%[0-9a-f]{2})+/gi, (m) => { try { return decodeURIComponent(m); } catch { return m; } });
// QA r2 B1: no finite look-alike table. A word that mixes Latin letters with Cyrillic, Greek, IPA or Latin Extended-B letters is refused outright.
const MIXED = /(?=[\p{L}\p{M}]*[A-Za-z])[\p{L}\p{M}]*[\p{Script=Cyrillic}\p{Script=Greek}\u0180-\u02AF]/u;
// en/pt plus es, fr, de, it hint words (QA r3 B1). The value may sit on the hint line or on the 3 lines after it.
const HINT = /key|token|secret|passw(?:or)?[dt]|pwd|senha|segredo|credential|auth|bearer|cookie|session|clave|contrase[ñn]a|llave|mot de passe|(?<![\p{L}])cl[eé](?![\p{L}])|jeton|kennwort|schl(?:ü|ue?)ssel|geheimnis|segreto|chiave|parola d['’]ordine/giu;
const VALUE = /[A-Za-z0-9_+\/=.-]{16,}|[:=]\s*\S{16,}/;
// A hint word followed, on its line or on the next 3, by a 16+ character blob or a value after ':'/'='. No digit needed (fail closed).
const blobNearHint = (t) => { const ls = t.split('\n'); return ls.some((l, i) => [...l.matchAll(HINT)].some((m) => VALUE.test(l.slice(m.index + m[0].length)) || ls.slice(i + 1, i + 4).some((x) => VALUE.test(x)))); };
// Host/connection context only, so "version 10.1.2.3" is prose. Host suffixes only after a hostname label ("nas.local", not "the .local setting").
const IP = '(?:10(?:\\.\\d{1,3}){3}|172\\.(?:1[6-9]|2\\d|3[01])(?:\\.\\d{1,3}){2}|192\\.168(?:\\.\\d{1,3}){2})(?![\\d.]*\\d)';
const INTERNAL = [
  /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:internal|local|corp|lan|intranet)(?![\w-])/i,
  new RegExp(`(?:@|//|\\b(?:host|ip|addr(?:ess)?|server|from|to|connect(?:ed|ing|ion)?)\\b[\\s:=]*)${IP}|(?<![\\d.])${IP}:\\d`, 'i'),
];
const HEADER = /\b(?:proxy-authorization|authorization|set-cookie|cookie|x-api-key|x-auth-token|x-amz-security-token)\s*:/i;
const EXTRA = [
  HEADER, /\bBearer\s+(?!<token>)\S/i, /\bBasic\s+(?=[A-Za-z0-9+\/]*[\d])[A-Za-z0-9+\/]{8,}={0,2}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY/, /[a-z][a-z0-9+.-]*:\/\/[^\s/@]+:[^\s/@]*@/i, ...INTERNAL,
];
// Returns '' when clean, else why. Every check also runs on a URL-decoded form (one and two passes). Known limit (spec 034 §7):
// a short secret with no hint word and an arbitrary public hostname cannot be told from prose; the owner reads the text.
const looksSensitive = (text) => {
  const n = norm(text), d1 = norm(dec(n)), d2 = norm(dec(d1));
  // Marks and digits are dropped first, so p + combining mark + Cyrillic + digit inside a word is still one mixed word.
  if ([n, d1, d2].some((f) => MIXED.test(f.replace(/[\p{M}\p{Nd}]/gu, '')))) return 'it has look-alike non-Latin letters inside a Latin word (caracteres não latinos de aparência enganosa)';
  return [n, d1, d2].some((f) => SUSPICIOUS.some((re) => re.test(f)) || EXTRA.some((re) => re.test(f)) || redact(f) !== f || blobNearHint(f)) ? 'it still looks like it holds a path, address, token or long key after redaction' : '';
};
export function issueBody(r) {
  const kind = r.kind === 'enhancement' ? 'enhancement' : 'bug';
  const text = redact(md(r));
  // URL credentials are tested on the raw text too: redaction turns the password into <email> but leaves the user name.
  const why = looksSensitive(text) || (URL_CRED.test(md(r)) ? 'it holds a URL with credentials' : '');
  const bad = !!why;
  const f = (x) => safeText(redact(x));
  const fence = (x) => (x ? `\`\`\`\n${safeText(redact(x), true)}\n\`\`\`` : NP);
  const meta = `Class: ${f(r.cls)}; confidence: ${f(r.confidence)}; code: ${f(r.code) || 'none'}. AIPEx ${version()} on ${os.platform()}.`;
  const code = r.command || r.output ? fence([r.command && `$ ${r.command}`, r.output].filter(Boolean).join('\n')) : NP;
  const env = Object.values(r.env || {}).filter(Boolean).map(f).join(', ');
  const vals = kind === 'bug' ? [f(r.summary) || NP, NP, NP, code, env || meta, env ? meta : NP] : [f(r.summary) || NP, NP, NP, `${meta}\n\n${code}`];
  const body = SECTIONS[kind].map((h, i) => `## ${h}\n\n${vals[i]}`).join('\n\n') + '\n';
  return { kind, bad, why, body };
}
const ghOk = (env) => { const x = spawnSync('gh', ['auth', 'status'], { env, encoding: 'utf8', timeout: 20000 }); return !x.error && x.status === 0; };
function sendIssue(r, ctx) {
  const { env, ws, dir, roots, log, err, title, terminal } = ctx;
  const cfg = loadEffectiveConfig({ workspace: ws, env });
  if (cfg.ok && cfg.effective.reports.enabled === false) { err('report: reports.enabled is false'); return 4; }
  const { kind, bad, why, body } = issueBody(r);
  if (bad) { err(`report: ${why}. Nothing was sent; edit the draft and try again.`); return 7; }
  const file = path.join(dir, `${r.id}.issue.md`);
  const rel = path.relative(ws, file);
  const t = title.slice(0, 120);
  const manual = `gh issue create --repo ${ISSUE_REPO} --label ${kind} --title "${t}" --body-file ${rel}`;
  if (!ghOk(env)) { writeGuarded(file, body, roots); const link = issueLink(r, title, body, `https://github.com/${ISSUE_REPO}`); log(`${body.trimEnd()}\n\n# Queued, not sent: gh is missing or not signed in. After you read the text above, run:\n${manual}${link ? `\n# Without gh: open this prefilled link (nothing is sent until you submit):\n${link}` : ''}`); return 6; }
  const changeId = `rep-${r.id}`;
  const bind = crypto.createHash('sha256').update(JSON.stringify([ISSUE_REPO, kind, t, body])).digest('hex');
  const token = env.AIPEX_HUMAN_APPROVAL;
  if (!token) {
    const show = terminal && terminal(); // the owner reads the exact text on the terminal itself, not only in what the model relays
    if (show) show(`\n--- issue for ${ISSUE_REPO} (${kind}): ${t}\n${body}---\n`);
    const issued = issueApproval(changeId, { env, bind, ...(terminal ? { terminal } : {}) });
    if (!issued.ok) { err(issued.id === 'APPROVAL_STORE' ? `APPROVAL_STORE: ${APPROVAL_STORE_EN} / ${APPROVAL_STORE_PT}` : 'report: sending needs your yes at a terminal; there is none here, so nothing was sent. Run aipex report send --issue yourself in a terminal.'); return 5; }
    log(`${body.trimEnd()}\n\n# Not sent. Title: ${t}\n# Repository: ${ISSUE_REPO}, label ${kind}. If you read the text above and say yes, run again with AIPEX_HUMAN_APPROVAL set to the token printed in your terminal.`);
    return 0;
  }
  if (!consumeApproval(changeId, token, { env, bind })) { err('report: the approval token is not valid for this exact text. Nothing was sent.'); return 5; }
  // The approved string goes to gh on stdin: no file can be swapped between the yes and the send (QA B2). <id>.issue.md is only a copy to read.
  try { writeGuarded(file, body, roots); } catch { /* the copy is informative; never blocks the send */ }
  const x = spawnSync('gh', ['issue', 'create', '--repo', ISSUE_REPO, '--label', kind, '--title', t, '--body-file', '-'], { env, encoding: 'utf8', timeout: 60000, input: body });
  if (x.error || x.status !== 0) { err(`report: gh failed: ${redact(`${x.stderr || x.error?.message || ''}`).trim()}`); return 1; }
  log(`issue opened: ${redact(x.stdout).trim()}`);
  return 0;
}

export function cli(argv, { log = console.log, err = console.error, env = process.env, terminal = openTerminal } = {}) {
  const [sub, ...rest] = argv;
  const json = rest.includes('--json');
  const ws = findWorkspace(env);
  if (!['draft', 'list', 'show', 'send'].includes(sub)) { err(USAGE); return 2; }
  if (!ws) { err('report: no AIPe workspace found'); return 3; }
  const dir = wsPath(ws, 'reports');
  const roots = [stateDir(ws)];
  const read = (id) => { try { return JSON.parse(readRegularIn(path.join(dir, `${id}.json`), dir)); } catch { return null; } };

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
  const title = redact(`[${r.cls}] ${r.code || String(r.summary || '').slice(0, 60)}`).replace(/["$`\\!]/g, '').replace(/\s+/g, ' ');
  if (rest.includes('--issue')) return sendIssue(r, { env, ws, dir, roots, log, err, title, terminal });
  writeGuarded(path.join(dir, `${r.id}.md`), text, roots); // the file --body-file points at is the text shown
  const n = notice(r, id, env);
  const link = issueLink(r, title, text);
  log(`${text.trimEnd()}\n\n# Not sent. The owner reads the text above and, with a yes, runs:\ngh issue create --label ${r.kind === 'enhancement' ? 'enhancement' : 'bug'} --title "${title}" --body-file ${path.relative(ws, path.join(dir, `${r.id}.md`))}${link ? `\n# Without gh: open this prefilled link (nothing is sent until the owner submits):\n${link}` : ''}${n ? `\n# Agentistics notice (informative): ${n}` : ''}`);
  return 0;
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) process.exit(cli(process.argv.slice(2)));
