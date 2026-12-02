// `node scripts/gen-schemas.mjs`: rewrites schemas/policy.schema.json and schemas/config.schema.json (a test fails when they drift).
import { writeGuarded } from './lib/safe-fs.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSchemas } from './lib/schema-gen.mjs';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'schemas');
for (const [name, schema] of Object.entries(buildSchemas())) writeGuarded(path.join(dir, name), `${JSON.stringify(schema, null, 2)}\n`, [dir]);
