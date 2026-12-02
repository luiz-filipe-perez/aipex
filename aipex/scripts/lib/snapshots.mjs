// Spec 012 §3, §8: snapshot retention for `aipex doctor --fix-safe`. Keeps the newest 20 and anything younger than 90 days
// (so it deletes only what is beyond both limits). Only folders named like a change id; links and strangers stay.
import fs from 'node:fs';
import path from 'node:path';
import { userDir, userPath } from './paths.mjs';
import { removeTreeGuarded } from './safe-fs.mjs';

const ID = /^ch-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})-[0-9a-f]+$/;
export const KEEP_LAST = 20;
export const KEEP_DAYS = 90;

export function pruneSnapshots({ env, now }) {
  const base = userPath(env, 'snapshots');
  let names = [];
  try { names = fs.readdirSync(base); } catch { return []; }
  const dated = names.map((n) => ({ n, m: ID.exec(n) })).filter((x) => x.m && fs.lstatSync(path.join(base, x.n)).isDirectory())
    .map(({ n, m }) => ({ n, at: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) })).sort((a, b) => b.at - a.at || (a.n < b.n ? 1 : -1));
  const gone = dated.slice(KEEP_LAST).filter((x) => x.at < now - KEEP_DAYS * 86400e3);
  for (const x of gone) removeTreeGuarded(path.join(base, x.n), [userDir(env)]);
  return gone.map((x) => x.n);
}
