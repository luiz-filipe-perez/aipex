// `npm run test:live`: sets AIPEX_LIVE_HARNESS=1 (portable, no shell syntax) and runs only the live proof, under the same throwaway-HOME preload.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const r = spawnSync(process.execPath, ['--import', './tests/_isolate-home.mjs', '--test', 'tests/live-harness.test.mjs'], { cwd: root, stdio: 'inherit', env: { ...process.env, AIPEX_LIVE_HARNESS: '1' } });
process.exitCode = r.status ?? 1;
