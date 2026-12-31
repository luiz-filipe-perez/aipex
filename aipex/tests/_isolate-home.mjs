// Preloaded by `npm test` (`node --import ./tests/_isolate-home.mjs --test`): every test process gets its own throwaway
// HOME/USERPROFILE, so no test or command it spawns can read or write the real home (~/.aipex).
// The real home is kept in AIPEX_TEST_REAL_HOME for the guard test only. Tests that build their own env are unaffected.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// On Windows %TEMP% is often a short 8.3 name (RUNNER~1) while git answers with the long one: tests compare the two, so
// every test process works with the long form.
if (process.platform === 'win32') process.env.TEMP = process.env.TMP = fs.realpathSync.native(os.tmpdir());

const real = process.env.AIPEX_TEST_REAL_HOME || (process.platform === 'win32' ? process.env.USERPROFILE : process.env.HOME) || os.homedir();
const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'aipex-test-home-'));
process.env.AIPEX_TEST_REAL_HOME = real;
process.env.AIPEX_TEST_HOME = tmp;
process.env.HOME = tmp;
process.env.USERPROFILE = tmp;
delete process.env.AIPEX_HOME;
// The session that runs the suite may name a real project or config folder (Claude Code sets CLAUDE_PROJECT_DIR, which workspace
// discovery reads before the working folder): no command spawned by a test may inherit it.
for (const n of ['AIPEX_WORKSPACE', 'CLAUDE_PROJECT_DIR', 'CLAUDE_CONFIG_DIR', 'CLAUDE_PLUGIN_ROOT']) delete process.env[n];
// Workspace discovery walks up from the working folder (Spec 015), so a checkout under a folder that has its own `.aipex/` (a real
// workspace or the real home) would be read by every spawned command. Start every test process inside the throwaway home instead.
process.chdir(tmp);
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ } });
