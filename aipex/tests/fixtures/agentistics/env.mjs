// Test isolation for Spec 019: no test may reach the real Agentistics. The env drops AGENTOP_MANAGED_ID and every
// PATH folder that holds an `agentop`, so the read-only probe of role.mjs finds nothing unless a test puts a stub first.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const hasAgentop = (d) => ['agentop', 'agentop.cmd', 'agentop.exe'].some((n) => fs.existsSync(path.join(d, n)));

/** process.env (or `base`) without Agentistics: no AGENTOP_MANAGED_ID, no real agentop on PATH. */
export function isolatedEnv(base = process.env) {
  const e = { ...base };
  delete e.AGENTOP_MANAGED_ID;
  // On Windows a copy of process.env spells it `Path`: read any casing and keep one.
  const keys = Object.keys(e).filter((k) => k.toUpperCase() === 'PATH');
  const value = e.PATH ?? e[keys[0]];
  if (process.platform === 'win32') for (const k of keys) delete e[k];
  e.PATH = String(value || '').split(path.delimiter).filter((d) => d && !hasAgentop(d)).join(path.delimiter);
  return e;
}

/**
 * Writes a stub `agentop` into a fresh temp folder and returns { dir, log, env(extra) }.
 * The stub appends its argv (JSON) to `log` and answers `session ls --json` with `{ sessions }`; any other call exits 9.
 * `exit` forces an exit code; `sleepMs` delays the answer (timeout tests).
 */
export function fakeAgentop({ sessions = [], exit = 0, sleepMs = 0 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-agentop-'));
  const log = path.join(dir, 'calls.jsonl');
  const body = `const fs = require('node:fs');
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n');
const done = () => {
  const a = process.argv.slice(2).join(' ');
  if (${exit} !== 0) process.exit(${exit});
  if (a !== 'session ls --json') process.exit(9);
  process.stdout.write(JSON.stringify({ sessions: ${JSON.stringify(sessions)} }));
};
setTimeout(done, ${sleepMs});
`;
  const js = path.join(dir, 'agentop.cjs');
  fs.writeFileSync(js, body);
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(dir, 'agentop.cmd'), `@"${process.execPath}" "${js}" %*\r\n`);
  } else {
    fs.writeFileSync(path.join(dir, 'agentop'), `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`, { mode: 0o755 });
  }
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  const env = (extra = {}) => {
    const e = isolatedEnv();
    e.PATH = dir + path.delimiter + e.PATH;
    return { ...e, ...extra };
  };
  return { dir, log, calls, env };
}
