// Spec 046 F4: native gemini hook. `session-start` adds the role context; `pre-tool` is the explicit-model guard. See lib/native-hook-core.mjs.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cli } from './lib/native-hook-core.mjs';

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = cli('gemini', process.argv.slice(2));
