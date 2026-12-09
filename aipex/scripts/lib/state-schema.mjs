// Spec 044 R2: one check for every state file that carries `schema: "aipex/<name>/N"`.
// A file written by a newer AIPEx (N above what this version supports) is refused, never read as empty,
// never rewritten. The exit code is the one config and layout already use (3).
import { pick } from './common-i18n.mjs';

export const SCHEMA_NEWER_EXIT = 3;
export const SCHEMA_NEWER_TEXT = ['`{file}` was written by a newer AIPEx. Update AIPEx; nothing was written.', '`{file}` foi escrito por um AIPEx mais novo. Atualize o AIPEx; nada foi gravado.', '`{file}` lo escribió un AIPEx más nuevo. Actualiza AIPEx; no se escribió nada.'];

/** The N of `aipex/<name>/N`, or null when `schema` is not in that form. */
export function schemaVersion(schema) {
  const m = typeof schema === 'string' ? /^aipex\/[a-z-]+\/(\d+)$/.exec(schema) : null;
  return m ? Number(m[1]) : null;
}

/** True when the parsed JSON `j` carries `schema: "aipex/<name>/N"` with N above `supported`. */
export function isNewer(j, supported = 1) {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return false;
  const v = schemaVersion(j.schema);
  return v !== null && v > supported;
}

export class SchemaNewerError extends Error {
  constructor(file) {
    super(`SCHEMA_NEWER ${file}`);
    this.id = 'SCHEMA_NEWER';
    this.code = SCHEMA_NEWER_EXIT;
    this.file = file;
  }
  /** The text in `lang` (en, pt, es). */
  text(lang = 'en') { return pick(SCHEMA_NEWER_TEXT, lang).replace('{file}', this.file); }
  /** `{ message_en, message_pt, message_es }` for the JSON error object. */
  messages() { return { message_en: this.text('en'), message_pt: this.text('pt'), message_es: this.text('es') }; }
}

/** Throws SchemaNewerError when `j` is newer than `supported`; returns `j` otherwise. `file` is the display name. */
export function assertNotNewer(j, file, supported = 1) {
  if (isNewer(j, supported)) throw new SchemaNewerError(file);
  return j;
}

/** First line of a JSONL text that is newer than `supported`: used by the append-only logs. */
export function firstNewerLine(text, supported = 1) {
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (isNewer(j, supported)) return j;
  }
  return null;
}

/** The newer schema found in the existing text of a state file (a JSON document or JSONL lines), or null. */
export function newerIn(text, supported = 1) {
  const t = String(text);
  const trimmed = t.trimStart();
  if (trimmed.startsWith('{') && !t.trim().includes('\n{')) { try { const j = JSON.parse(t); return isNewer(j, supported) ? j : null; } catch { /* maybe JSONL */ } }
  return firstNewerLine(t, supported);
}

let installed = false;
/** A SchemaNewerError nobody caught ends the command with exit 3 and the three-language text, never with a stack trace. */
export function installSchemaNewerHandler(lang = () => 'en') {
  if (installed) return;
  installed = true;
  process.on('uncaughtException', (e) => {
    if (e instanceof SchemaNewerError) {
      process.stderr.write(`SCHEMA_NEWER: ${e.text(lang())}\n`);
      process.exit(SCHEMA_NEWER_EXIT);
    }
    process.stderr.write(`${e && e.stack ? e.stack : e}\n`);
    process.exit(1);
  });
}
