// Live probe: the Codex binary embeds the JSON Schemas of its hook command input/output. Usage:
//   agentop run --rm -- node probe-binary-schemas.mjs <codex-binary> <out-dir>
// Reads the binary as text (no execution, no HOME), cuts each `<event>.command.input|output` schema and writes it as JSON.
import fs from 'node:fs';
import path from 'node:path';

const [bin, outDir] = process.argv.slice(2);
const text = fs.readFileSync(bin).toString('latin1');
const WANT = ['pre-tool-use', 'session-start'];
fs.mkdirSync(outDir, { recursive: true });
for (const ev of WANT) for (const kind of ['input', 'output']) {
  const marker = `${ev}.command.${kind}{`;
  const at = text.indexOf(marker);
  if (at < 0) { console.error(`missing ${marker}`); process.exitCode = 1; continue; }
  const start = at + marker.length - 1;
  let depth = 0, end = -1, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === '{') depth++; else if (c === '}' && --depth === 0) { end = i + 1; break; }
  }
  fs.writeFileSync(path.join(outDir, `${ev}.${kind}.schema.json`), JSON.stringify(JSON.parse(text.slice(start, end)), null, 2) + '\n');
}
