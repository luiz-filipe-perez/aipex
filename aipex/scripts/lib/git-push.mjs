// Spec 047 §5: scan of the commits a push sends. Only ADDED lines are looked at; a match is reported as rule id + short commit + file + line + a
// truncated fingerprint (a hash), never as the value. Reads go through `git` in the repository only: no network, no remote lookup.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { RULES } from './report-core.mjs';
import { writeGuarded } from './safe-fs.mjs';

export const TERMS_FILE = 'aipex-push-policy.json';
export const BYPASS_FILE = 'aipex-push-bypass.log';
const ZERO = /^0+$/;
const MAX_COMMITS = 5000;
const SKIP_RULES = new Set(['email', 'path']); // privacy redaction rules, not secret detection
const VALUE_RULES = new Set(['secret-json', 'secret-assign']); // key=value shapes need a value that looks real

export const fingerprint = (rule, value) => createHash('sha256').update(`${rule}\0${value}`).digest('hex').slice(0, 12);

/** `*` within a segment, `**` across segments, `?` one character. */
export function globToRe(g) {
  let out = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') { if (g[i + 1] === '*') { out += '.*'; i++; if (g[i + 1] === '/') i++; } else out += '[^/]*'; }
    else if (c === '?') out += '[^/]';
    else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
}

/** Findings of one added line: [{rule, value}]. Values stay in memory only. */
export function scanLine(text, denyLower = []) {
  const hits = [];
  for (const [re, , id] of RULES) {
    if (SKIP_RULES.has(id)) continue;
    for (const m of text.matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`))) {
      if (VALUE_RULES.has(id)) {
        const v = String(m[2] ?? '').replace(/^["']|["']$/g, '');
        if (v.length < 8 || /^[<${]/.test(v)) continue;
      }
      hits.push({ rule: id, value: m[0] });
    }
  }
  if (denyLower.length) {
    const low = text.toLowerCase();
    for (const t of denyLower) if (low.includes(t)) hits.push({ rule: 'deny-term', value: t });
  }
  return hits;
}

/** Added lines of a unified diff (-U0): [{file, line, text}]. */
export function* addedLines(diff) {
  let file = null, line = 0, inHunk = false;
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('diff --git ')) { inHunk = false; file = null; continue; }
    if (!inHunk && raw.startsWith('+++ ')) { const p = raw.slice(4).replace(/\t.*$/, ''); file = p === '/dev/null' ? null : p.replace(/^b\//, ''); continue; }
    const h = /^@@ -\S+ \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (h) { inHunk = true; line = Number(h[1]); continue; }
    if (!inHunk || file === null) continue;
    if (raw.startsWith('+')) { yield { file, line, text: raw.slice(1) }; line++; }
  }
}

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 });

/** Reads the deny-term list kept in the git dir. {state:'absent'|'ok'|'bad', terms:[lowercase]}. Only a missing file means "no terms". */
export function loadTerms(commonDir) {
  const file = path.join(commonDir, TERMS_FILE);
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { return { state: e && e.code === 'ENOENT' ? 'absent' : 'bad', terms: [], file }; }
  try {
    const j = JSON.parse(raw);
    if (!j || !Array.isArray(j.denyTerms) || !j.denyTerms.every((t) => typeof t === 'string')) return { state: 'bad', terms: [], file };
    return { state: 'ok', terms: j.denyTerms.map((t) => t.toLowerCase()).filter(Boolean), file };
  } catch { return { state: 'bad', terms: [], file }; }
}

export function saveTerms(commonDir, terms) {
  writeGuarded(path.join(commonDir, TERMS_FILE), `${JSON.stringify({ schema: 'aipex/git-push-terms/1', denyTerms: terms }, null, 2)}\n`, [commonDir], { mode: 0o600 });
}

/** The commits a push sends: per ref `remoteSha..localSha`, or the whole new history (minus what this remote already has) when the remote ref is new or its sha is unknown here. */
export function outgoingCommits(cwd, refs, remoteName) {
  const seen = new Set();
  const order = [];
  const add = (out) => { for (const c of out.split('\n').filter(Boolean)) if (!seen.has(c)) { seen.add(c); order.push(c); } };
  for (const r of refs) {
    if (ZERO.test(r.localSha)) continue; // a delete sends no commits
    const fresh = () => add(git(cwd, ['rev-list', '--reverse', r.localSha, ...(/^[A-Za-z0-9._-]+$/.test(remoteName || '') ? ['--not', `--remotes=${remoteName}`] : [])]));
    if (ZERO.test(r.remoteSha)) { fresh(); continue; }
    try { add(git(cwd, ['rev-list', '--reverse', `${r.remoteSha}..${r.localSha}`])); } catch { fresh(); } // a force-push whose old tip is gone here
    if (order.length > MAX_COMMITS) break;
  }
  return order.slice(0, MAX_COMMITS);
}

/** Scan result: {findings:[{commit,file,line,rule,fp}], error:boolean}. `allow` is the policy allowlist; allowed hits are dropped here. */
export function scanPush({ cwd, refs, remoteName, allow, terms }) {
  const findings = [];
  const pathRes = (allow.paths || []).map(globToRe);
  const fps = new Set(allow.fingerprints || []);
  const key = new Set();
  try {
    for (const sha of outgoingCommits(cwd, refs, remoteName)) {
      const diff = git(cwd, ['-c', 'core.quotepath=false', 'diff-tree', '-r', '-p', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '-m', '--root', '--no-commit-id', sha]);
      for (const l of addedLines(diff)) {
        if (pathRes.some((re) => re.test(l.file))) continue;
        for (const h of scanLine(l.text, terms)) {
          const fp = fingerprint(h.rule, h.value);
          if (fps.has(fp)) continue;
          const k = `${sha}\0${l.file}\0${l.line}\0${h.rule}\0${fp}`;
          if (key.has(k)) continue;
          key.add(k);
          findings.push({ commit: sha.slice(0, 8), file: l.file, line: l.line, rule: h.rule, fp });
        }
      }
    }
  } catch { return { findings: [], error: true }; }
  return { findings, error: false };
}

/** Local record that a push was released by the override: when, which remote refs, which rule ids. Never a value, never a url. */
export function recordBypass(commonDir, refs, findings, now = new Date()) {
  const rec = { at: now.toISOString(), refs: refs.map((r) => r.remoteRef).filter(Boolean), rules: [...new Set(findings.map((f) => f.rule))], count: findings.length };
  writeGuarded(path.join(commonDir, BYPASS_FILE), `${JSON.stringify(rec)}\n`, [commonDir], { append: true });
  return rec;
}
