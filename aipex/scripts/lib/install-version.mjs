// Spec 044 R8: which AIPEx is this, and where did it come from. Used by `aipex --version` and `aipex status`.
// A runtime copy knows its origin from its manifest (written at install time); a checkout asks git. Never throws.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const git = (root, args) => {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 4000 });
  return !r.error && r.status === 0 ? r.stdout.trim() : null;
};
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const TAG_RE = /^aipex-v\d+\.\d+\.\d+$/;

/** The origin of the tree at `root` (a checkout of the repo's `aipex/` folder, or a runtime copy). */
export function gitOrigin(root) {
  const top = git(root, ['rev-parse', '--show-toplevel']);
  if (top === null) return { source: 'unknown', ref: null, commit: null };
  const commit = git(root, ['rev-parse', '--short', 'HEAD']);
  const tag = (git(root, ['tag', '--points-at', 'HEAD', '--list', 'aipex-v*']) || '').split('\n').map((s) => s.trim()).filter((t) => TAG_RE.test(t)).sort().pop() || null;
  if (tag) return { source: 'tag', ref: tag, commit };
  const branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  return { source: 'checkout', ref: branch && branch !== 'HEAD' ? branch : null, commit };
}

/** `{ version, source: 'tag'|'checkout'|'runtime'|'unknown', ref, commit }` for the tree at `root`. */
export function describeInstall(root) {
  const pkg = readJson(path.join(root, 'package.json'));
  const version = pkg && typeof pkg.version === 'string' ? pkg.version : 'unknown';
  const m = readJson(path.join(root, 'manifest.json'));
  if (m && m.origin && typeof m.origin === 'object') {
    const o = m.origin;
    return { version, source: 'runtime', ref: typeof o.ref === 'string' ? o.ref : null, commit: typeof o.commit === 'string' ? o.commit : null,
      from: typeof o.source === 'string' ? o.source : null };
  }
  return { version, ...gitOrigin(root), from: null };
}

/** The "where from" words of one description, in `lang`. */
export function fromText(d, lang) {
  const W = (en, pt, es) => (lang === 'pt' ? pt : lang === 'es' ? es : en);
  const kind = d.source === 'runtime' ? d.from : d.source;
  if (kind === 'tag') return `${W('release', 'release', 'release')} ${d.ref}${d.commit ? ` (${d.commit})` : ''}`;
  if (kind === 'checkout') return `${W('checkout', 'checkout', 'checkout')}${d.ref ? ` ${d.ref}` : ''}${d.commit ? ` ${d.commit}` : ''}`.trim();
  return W('source unknown', 'origem desconhecida', 'origen desconocido');
}
