// Spec 034: build a redacted problem-report draft. Pure: no I/O, no network.
import { createHash } from 'node:crypto';

const CLASSES = new Set(['hard', 'flow', 'friction']);
const CONF = new Set(['certain', 'likely', 'suspected']);
const RULES = [
  [/\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{10,}/g, '<token>'],
  [/\b(?:sk|pk|xox[bp])[-_][A-Za-z0-9_-]{10,}/g, '<token>'],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '<email>'],
  [/\\\\wsl\.localhost\\[^\s'"`]*/g, '<path>'],
  [/(?:\/home|\/Users)\/[^\s'"`/]+(?:\/[^\s'"`]*)?/g, '<path>'],
  [/[A-Za-z]:\\Users\\[^\s'"`\\]+(?:\\[^\s'"`]*)?/g, '<path>'],
];

export const redact = (text) => RULES.reduce((t, [re, to]) => t.replace(re, to), String(text ?? ''));

export const fingerprint = ({ cls, code = '', command = '' }) =>
  createHash('sha256').update(`${cls}|${code}|${command}`).digest('hex').slice(0, 12);

/** @returns the draft object; throws RangeError on a bad class or confidence. */
export function makeReport({ cls, confidence, code = '', command = '', output = '', summary = '', version = '', harness = '', os = '' }) {
  if (!CLASSES.has(cls)) throw new RangeError(`unknown class: ${cls}`);
  if (!CONF.has(confidence)) throw new RangeError(`unknown confidence: ${confidence}`);
  const ask = cls !== 'friction' && confidence !== 'suspected';
  return {
    id: fingerprint({ cls, code, command: redact(command) }),
    cls, confidence, code,
    command: redact(command), summary: redact(summary), output: redact(output),
    env: { version, harness, os },
    askToSend: ask,
  };
}
