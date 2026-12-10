// Spec 034: build a redacted problem-report draft. Pure: no I/O, no network.
import { createHash } from 'node:crypto';

const CLASSES = new Set(['hard', 'flow', 'friction']);
const CONF = new Set(['certain', 'likely', 'suspected']);
// Order matters: secrets first, then e-mails, then paths. Known limit (spec 034 §4): names of
// repositories, companies, hostnames and people are not detected; unquoted paths with spaces stop at the space.
const HOME = String.raw`(?:\/home\/|\/Users\/|\/mnt\/[a-z]\/Users\/|\/root\b|~\/|[A-Za-z]:[\\/]Users[\\/]|\\\\wsl(?:\.localhost|\$)\\)`;
export const RULES = [
  [/\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g, '<token>', 'jwt'],
  [/\bBearer\s+[\w.~+/=-]{8,}/gi, 'Bearer <token>', 'bearer'],
  [/\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{10,}/g, '<token>', 'github-token'],
  [/\b(?:sk|pk|xox[bp])[-_][A-Za-z0-9_-]{10,}/g, '<token>', 'api-key'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '<token>', 'aws-key'],
  [/\bAIza[\w-]{35}/g, '<token>', 'google-key'],
  [/\bglpat-[\w-]{20,}/g, '<token>', 'gitlab-token'],
  [/\bnpm_[A-Za-z0-9]{20,}/g, '<token>', 'npm-token'],
  [/("[\w.-]*(?:key|secret|token|password|passwd|pwd|credential)[\w.-]*"\s*:\s*)("[^"]*")/gi, '$1"<secret>"', 'secret-json'],
  [/\b([\w.-]*(?:key|secret|token|password|passwd|pwd|credential)[\w.-]*)=("[^"]*"|'[^']*'|[^\s'"`]+)/gi, '$1=<secret>', 'secret-assign'],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '<email>', 'email'],
  [new RegExp(`(["'\`])${HOME}[^\\n]*?\\1`, 'gi'), '$1<path>$1', 'path'],
  [new RegExp(`(?<![\\w.])${HOME}[^\\s'"\`]*`, 'gi'), '<path>', 'path'],
];

// Each rule is [pattern, replacement, id]; the id is what spec 047 §5 prints instead of a matched value.
export const redact = (text) => RULES.reduce((t, [re, to]) => t.replace(re, to), String(text ?? ''));

// Script basename, not its directory: two scripts called by absolute path stay different problems (QA N8).
const baseName = (c) => c.replace(/(?:[A-Za-z]:)?[^\s'"`]*[\\/](?=[^\s\\/'"`])/g, '');

export const fingerprint = ({ cls, code = '', command = '', kind = 'bug' }) =>
  createHash('sha256').update(`${cls}|${code}|${command}${kind === 'enhancement' ? '|enhancement' : ''}`).digest('hex').slice(0, 12);

/** @returns the draft object; throws RangeError on a bad class or confidence. */
export function makeReport({ kind = 'bug', cls, confidence, code = '', command = '', output = '', summary = '', version = '', harness = '', os = '' }) {
  if (!CLASSES.has(cls)) throw new RangeError(cls === undefined ? 'missing --class hard|flow|friction' : `unknown class: ${cls}`);
  if (!CONF.has(confidence)) throw new RangeError(confidence === undefined ? 'missing --confidence certain|likely|suspected' : `unknown confidence: ${confidence}`);
  if (kind !== 'bug' && kind !== 'enhancement') throw new RangeError(`unknown kind: ${kind}`);
  const ask = cls !== 'friction' && confidence !== 'suspected';
  return {
    id: fingerprint({ cls, code: redact(code), command: redact(baseName(command)), kind }),
    kind, cls, confidence, code: redact(code),
    command: redact(command), summary: redact(summary), output: redact(output),
    env: { version: redact(version), harness: redact(harness), os: redact(os) },
    askToSend: ask,
  };
}
