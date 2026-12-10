// Spec 047 §5: scan of the commits a push sends. Only ADDED lines are looked at; a match is reported as rule id + short commit + file + line + a
// truncated fingerprint (a hash; none for a deny term, a hash of a word can be reversed), never as the value. Reads go through `git` in the repository only: no network, no remote lookup.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { RULES } from './report-core.mjs';
import { writeGuarded } from './safe-fs.mjs';

export const TERMS_FILE = 'aipex-push-policy.json';
export const BYPASS_FILE = 'aipex-push-bypass.log';
const ZERO = /^0+$/;
export const MAX_COMMITS = 5000;
export const TRAILER_LINE = /^AIPEx-(?:Task|Harness|Model|Session):/im; // matched against the commit's trailer block only (git's own parse), key case ignored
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
    const low = text.normalize('NFC').toLowerCase();
    for (const t of denyLower) if (low.includes(t)) hits.push({ rule: 'deny-term', value: t });
  }
  return hits;
}

/** A file path with every secret-rule or deny-term match replaced by `<rule>`, so a path can be printed without carrying the value. If anything still matches, the whole path is hidden. */
export function maskPath(file, denyLower = []) {
  let p = file.normalize('NFC');
  for (const h of scanLine(p, denyLower)) {
    if (h.rule === 'deny-term') p = p.replace(new RegExp(h.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '<deny-term>');
    else p = p.split(h.value).join(`<${h.rule}>`);
  }
  return scanLine(p, denyLower).length ? '<path>' : p;
}

/** Undoes git's C-quoting of a path (`"a\\"b"`): `\\"`, `\\\\`, `\\t`, `\\n` and octal bytes. An unquoted path is returned as is. */
export function unquotePath(p) {
  if (!(p.length >= 2 && p.startsWith('"') && p.endsWith('"'))) return p;
  const bytes = [];
  const body = p.slice(1, -1);
  const esc = { t: 9, n: 10, r: 13, a: 7, b: 8, f: 12, v: 11, '"': 34, '\\': 92 };
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== '\\') { bytes.push(...Buffer.from(body[i])); continue; }
    const o = /^[0-7]{1,3}/.exec(body.slice(i + 1));
    if (o) { bytes.push(parseInt(o[0], 8) & 255); i += o[0].length; continue; }
    i++;
    if (body[i] in esc) bytes.push(esc[body[i]]); else bytes.push(...Buffer.from(`\\${body[i] ?? ''}`));
  }
  return Buffer.from(bytes).toString('utf8');
}

/** Added lines of a unified diff (-U0): [{file, line, text}]. */
export function* addedLines(diff) {
  let file = null, line = 0, inHunk = false;
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('diff --git ')) { inHunk = false; file = null; continue; }
    if (!inHunk && raw.startsWith('+++ ')) { const p = raw.slice(4).replace(/\t.*$/, ''); file = p === '/dev/null' ? null : unquotePath(p).replace(/^b\//, ''); continue; }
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
    return { state: 'ok', terms: j.denyTerms.map((t) => t.normalize('NFC').toLowerCase()).filter(Boolean), file };
  } catch { return { state: 'bad', terms: [], file }; }
}

export function saveTerms(commonDir, terms) {
  writeGuarded(path.join(commonDir, TERMS_FILE), `${JSON.stringify({ schema: 'aipex/git-push-terms/1', denyTerms: terms }, null, 2)}\n`, [commonDir], { mode: 0o600 });
}

const LOG_FMT = '--format=%H%x00%P%x00%(trailers:only,unfold)%x01';
const LOG_BASE = ['log', '--reverse', '--no-color', '--no-show-signature', LOG_FMT];
const parseLog = (out) => out.split('\x01').map((rec) => rec.replace(/^\n/, '')).filter((rec) => rec.length).map((rec) => { const [sha, parents, trailers] = rec.split('\0'); return { sha, parents: parents.split(' ').filter(Boolean), trailers: trailers || '' }; });

/**
 * The commits a push sends, with their parents and trailer block (one `git log` per ref, never one process per commit). Per ref:
 * `local --not <remoteSha> --remotes=<name>` when the ref exists on the remote (so a commit the remote already has by ANY ref is not blamed),
 * or only `remoteSha..local` when the remote is a bare url (no name to list its refs by); a new remote ref is judged over the whole new history minus what this remote has.
 * {commits:[{sha,parents,trailers}], over, failed}: `over` when more than `max` go out (`max` Infinity = no cap).
 */
export function outgoingCommits(cwd, refs, remoteName, max = MAX_COMMITS) {
  const seen = new Set();
  const order = [];
  const add = (out) => { for (const c of parseLog(out)) if (!seen.has(c.sha)) { seen.add(c.sha); order.push(c); } };
  const known = /^[A-Za-z0-9._-]+$/.test(remoteName || '') ? [`--remotes=${remoteName}`] : [];
  let failed = false;
  for (const r of refs) {
    if (ZERO.test(r.localSha)) continue; // a delete sends no commits
    try {
      const fresh = () => add(git(cwd, [...LOG_BASE, r.localSha, ...(known.length ? ['--not', ...known] : []), '--']));
      if (ZERO.test(r.remoteSha)) { fresh(); continue; }
      try { add(git(cwd, [...LOG_BASE, r.localSha, '--not', r.remoteSha, ...known, '--'])); } catch { fresh(); } // a force-push whose old tip is gone here
    } catch { failed = true; } // one ref cannot be read: the others are still scanned, and the scan reports it was incomplete
    if (order.length > max) break;
  }
  return { commits: order.slice(0, max), over: order.length > max, failed };
}

const DIFF_FLAGS = ['-c', 'core.quotepath=false'];
const DIFF_OPTS = ['-r', '-p', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '-M'];
const keyOf = (l) => `${l.file}\0${l.line}\0${l.text}`;

/** Lines a commit adds. A merge counts only lines that are new against EVERY parent (so what a merge brings from a branch the remote already has is not blamed, and an evil merge still is). A pure rename adds nothing. */
function newLines(cwd, sha, parents) {
  if (parents.length <= 1) return [...addedLines(git(cwd, [...DIFF_FLAGS, 'diff-tree', ...DIFF_OPTS, '--root', '--no-commit-id', sha]))];
  let common = null;
  for (const p of parents) {
    const lines = [...addedLines(git(cwd, [...DIFF_FLAGS, 'diff', ...DIFF_OPTS, p, sha]))];
    const keys = new Set(lines.map(keyOf));
    common = common === null ? lines : common.filter((l) => keys.has(keyOf(l)));
  }
  return common;
}

/**
 * Scan result: {findings:[{commit,file,line,rule,fp}], trailerCommits:[short], over, error}. `allow` is the policy allowlist; allowed hits are dropped here.
 * `file` is always masked (never carries a value); `fp` is null for a deny term and a deny-term hit is never matched against `allow.fingerprints`.
 * An error mid-scan keeps what was already proven (`error` true); only a scan that proved nothing is "skipped".
 */
export function scanPush({ cwd, refs, remoteName, allow = {}, terms = [], content = true, trailers = false, max = MAX_COMMITS }) {
  const findings = [];
  const trailerCommits = [];
  let over = false;
  let failedRef = false;
  const pathRes = (allow.paths || []).map(globToRe);
  const fps = new Set(allow.fingerprints || []);
  const key = new Set();
  try {
    const out = outgoingCommits(cwd, refs, remoteName, content ? max : Infinity); // the cap guards the content scan only
    over = out.over;
    if (out.failed) failedRef = true;
    for (const { sha, parents, trailers: block } of out.commits) {
      if (trailers && TRAILER_LINE.test(block)) trailerCommits.push(sha.slice(0, 8));
      if (!content) continue;
      for (const l of newLines(cwd, sha, parents)) {
        if (pathRes.some((re) => re.test(l.file))) continue;
        for (const h of scanLine(l.text, terms)) {
          const fp = fingerprint(h.rule, h.value);
          if (h.rule !== 'deny-term' && fps.has(fp)) continue;
          const k = `${sha}\0${l.file}\0${l.line}\0${h.rule}\0${fp}`;
          if (key.has(k)) continue;
          key.add(k);
          findings.push({ commit: sha.slice(0, 8), file: maskPath(l.file, terms), line: l.line, rule: h.rule, fp: h.rule === 'deny-term' ? null : fp });
        }
      }
    }
  } catch { return { findings, trailerCommits, over, error: true }; }
  return { findings, trailerCommits, over, error: failedRef };
}

/** Local record that a push was released by the override: when, which remote refs, which rule ids and which block reasons (ids only). Never a value, never a url. */
export function recordBypass(commonDir, refs, findings, reasons = [], now = new Date()) {
  const rec = { at: now.toISOString(), refs: refs.map((r) => r.remoteRef).filter(Boolean), rules: [...new Set(findings.map((f) => f.rule))], reasons: [...new Set(reasons)], count: findings.length };
  writeGuarded(path.join(commonDir, BYPASS_FILE), `${JSON.stringify(rec)}\n`, [commonDir], { append: true });
  return rec;
}
