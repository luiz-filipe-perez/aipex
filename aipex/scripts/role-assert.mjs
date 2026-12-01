#!/usr/bin/env node
// `aipex role assert --want <role> [--json] < readback.json` (Spec 033). Exit 0 ok, 3 mismatch/unverified, 2 usage.
import fs from 'node:fs';
import { assertRole } from './lib/role-assert-core.mjs';

const argv = process.argv.slice(2);
const i = argv.indexOf('--want');
const want = i >= 0 ? argv[i + 1] : undefined;
if (!['leader', 'manager', 'worker'].includes(want)) {
  console.error('usage: aipex role assert --want leader|manager|worker [--json] < readback.json');
  process.exit(2);
}
let readback = null;
try { readback = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { /* unverified below */ }
const r = assertRole(want, readback);
console.log(argv.includes('--json') ? JSON.stringify(r) : r.ok ? `role ok: ${want}` : `${r.code}: wanted ${want}, read back ${r.got ?? 'nothing'}`);
process.exit(r.ok ? 0 : 3);
