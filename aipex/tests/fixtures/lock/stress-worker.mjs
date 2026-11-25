// One contender of the multi-process lock stress test (tests/lock.test.mjs), after the gate 6 QA's stress.mjs.
// argv: <dir> <iterations> <crash percent>. Each turn takes `<dir>/x.lock`, checks that nobody else is inside (a
// marker file taken by exclusive create), bumps a shared counter, and releases; a few turns exit with the lock held,
// as a crash. One JSON line per process is appended to `<dir>/res`.
import fs from 'node:fs';
import path from 'node:path';
import { acquireLock } from '../../../scripts/lib/safe-fs.mjs';

const [dir, iters, crashPct] = process.argv.slice(2);
const lock = path.join(dir, 'x.lock');
const count = path.join(dir, 'count');
const marker = path.join(dir, 'marker');
let done = 0, violations = 0, failed = 0;
const report = (extra = {}) => fs.appendFileSync(path.join(dir, 'res'), JSON.stringify({ done, violations, failed, ...extra }) + '\n');
for (let i = 0; i < Number(iters); i++) {
  const release = acquireLock(lock, [dir], { tries: 4000, waitMs: 1 });
  if (!release) { failed++; continue; }
  try { fs.writeFileSync(marker, String(process.pid), { flag: 'wx' }); } catch { violations++; }
  const n = Number(fs.readFileSync(count, 'utf8'));
  if (Math.random() < 0.2) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
  fs.writeFileSync(count, String(n + 1));
  done++;
  fs.rmSync(marker, { force: true });
  if (Math.random() * 100 < Number(crashPct)) { report({ crashed: true }); process.exit(0); } // the lock stays held
  release();
}
report();
