// Nay roster writer (Spec 019 §3.5). Called by role.mjs after `set` and `inherit`, only while the adapter is active.
// Writes `<ws>/.aipex/nay/roster.json` and `README.md` through safe-fs, and only when their content changed.
import fs from 'node:fs';
import path from 'node:path';
import { wsPath, wsDisplay } from './paths.mjs';
import { writeGuarded } from './safe-fs.mjs';
import { buildNayRoster } from './agentistics-core.mjs';

const ROSTER = `${wsDisplay('nay')}/roster.json`;
const README = {
  en: `# Nay: contract for the own-agent

AIPEx writes this folder only while Agentistics is active. Nay is the personal assistant of the owner, parallel to the
manager. She is never above the manager and never a required step.

Read: \`${ROSTER}\`, board rollups, session states, handoff documents, \`aipex limits\`.
Never read: full session transcripts or secret values (\`vault://\` references only).

Rules:
- With a live manager (arrangement B), talk to the manager before talking to front leaders.
- Without a manager (arrangement A), you may coordinate cross-front questions; no role or superior changes.
- Never change the role of an existing session. Never edit product repositories or dispatch front workers.
- Never close a leader that has live workers. Never hide or delay an owner decision; the owner's word wins.
- Two or more live fronts contend and there is no live manager: ask the user in one line, "Open a manager for them?".
  Only after the user's yes, for that opening, open one manager. The yes is never reused.
`,
  pt: `# Nay: contrato do own-agent

O AIPEx escreve esta pasta so enquanto o Agentistics esta ativo. A Nay e a assistente pessoal do dono, em paralelo ao
gerente. Ela nunca fica acima do gerente e nunca e um passo obrigatorio.

Le: \`${ROSTER}\`, resumos do quadro, estado das sessoes, documentos de passagem, \`aipex limits\`.
Nunca le: transcricoes inteiras de sessao nem valores de segredo (so referencias \`vault://\`).

Regras:
- Com gerente vivo (arranjo B), fale com o gerente antes de falar com os lideres das frentes.
- Sem gerente (arranjo A), pode coordenar duvidas entre frentes; sem mudar papel nem superior.
- Nunca mude o papel de uma sessao existente. Nunca edite repositorio de produto nem despache worker de frente.
- Nunca feche um lider que tem worker vivo. Nunca esconda nem atrase uma decisao do dono; a palavra do dono vence.
- Duas ou mais frentes vivas disputam e nao ha gerente vivo: pergunte ao usuario em uma linha, "Abrir um gerente?".
  So depois do sim, para aquela abertura, abra um gerente. O sim nunca vale para outra abertura.
`,
};

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

/** Writes the roster and README; returns true when a file changed. Throws on a write error (the caller swallows it). */
export function writeNay({ ws, records, live, now, lang = 'en' }) {
  const dir = path.join(wsPath(ws, 'nay'));
  let workspaceId = null;
  try { const w = JSON.parse(fs.readFileSync(wsPath(ws, 'workspace'), 'utf8')); if (typeof w.id === 'string') workspaceId = w.id; } catch {}
  const roster = buildNayRoster({ records, live, workspaceId, now });
  const file = path.join(dir, 'roster.json');
  let prev = null;
  try { prev = JSON.parse(read(file)); } catch {}
  const same = prev && JSON.stringify({ ...prev, updatedAt: 0 }) === JSON.stringify({ ...roster, updatedAt: 0 });
  let changed = false;
  if (!same) { writeGuarded(file, `${JSON.stringify(roster, null, 2)}\n`, [ws]); changed = true; }
  const readme = path.join(dir, 'README.md');
  const text = README[lang === 'pt' ? 'pt' : 'en'];
  if (read(readme) !== text) { writeGuarded(readme, text, [ws]); changed = true; }
  return changed;
}
