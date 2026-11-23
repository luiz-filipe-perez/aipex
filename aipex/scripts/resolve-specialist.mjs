#!/usr/bin/env node
// Resolve repo/package/role to exactly one specialist persona and print one JSON object.
// Exit codes: 0 ok, 2 usage, 3 registry/path invalid, 4 not found, 5 ambiguous.
import { run } from './lib/resolve-core.mjs';

const r = run(process.argv.slice(2));
if (r.stdout) process.stdout.write(r.stdout);
if (r.stderr) process.stderr.write(r.stderr);
process.exitCode = r.code;
