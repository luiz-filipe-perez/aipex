#!/usr/bin/env node
// `aipex role assert --want <role> [--json] < readback.json` (Spec 033). Exit 0 ok, 3 mismatch/unverified, 2 usage.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assertRole } from './lib/role-assert-core.mjs';

export function cli(argv, { log = console.log } = {}) {
  const i = argv.indexOf('--want');
  const want = i >= 0 ? argv[i + 1] : undefined;
  if (!['leader', 'manager', 'worker'].includes(want)) {
    console.error('usage: aipex role assert --want leader|manager|worker [--json] < readback.json');
    return 2;
  }
  let readback = null;
  try { readback = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { /* unverified below */ }
  const r = assertRole(want, readback);
  log(argv.includes('--json') ? JSON.stringify(r) : r.ok ? `role ok: ${want}` : `${r.code}: wanted ${want}, read back ${r.got ?? 'nothing'}`);
  return r.ok ? 0 : 3;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = cli(process.argv.slice(2));
