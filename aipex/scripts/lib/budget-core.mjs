// Spec 014 budget measurement: one place, used by tests/budget.test.mjs and `aipex doctor --budget`.
// Node built-ins only, local files only, no telemetry.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { MAX_CTX, estTokens } from './context-budget.mjs';
import { aipeDir } from './paths.mjs';
import { writeGuarded, removeTreeGuarded, makeDirGuarded } from './safe-fs.mjs';

export const CAP = { description: 300, descriptionsCombined: 3000, skillBody: 120, block: 40, adjustments: 1000 };

export function frontMatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!m) return { description: '', body: text };
  const d = /^description:\s*(.*)$/m.exec(m[1]);
  const description = d ? d[1].trim().replace(/^(['"])(.*)\1$/, '$2') : '';
  return { description, body: text.slice(m[0].length) };
}

export const lineCount = (s) => (s.replace(/\n+$/, '') === '' ? 0 : s.replace(/\n+$/, '').split('\n').length);

/** The shipped skill, agent and method files under `root`, discovered, never listed by hand. */
export function shipped(root) {
  const list = [];
  for (const d of fs.readdirSync(path.join(root, 'skills'))) {
    const f = path.join('skills', d, 'SKILL.md');
    if (fs.existsSync(path.join(root, f))) list.push([f, 'skill']);
  }
  for (const n of fs.readdirSync(path.join(root, 'agents'))) if (n.endsWith('.md')) list.push([path.join('agents', n), 'agent']);
  for (const n of fs.readdirSync(path.join(root, 'method'))) if (n.endsWith('.md')) list.push([path.join('method', n), 'method']);
  return list;
}

/** Worst case of the SessionStart line (max ids and names, dead superior), measured through role.mjs in a throwaway home. */
export function worstSessionStart(root, lang, env = process.env) {
  const base = fs.realpathSync(os.tmpdir());
  const tmp = (p) => fs.mkdtempSync(path.join(base, p));
  const ws = tmp('aipex-bud-ws-');
  const home = tmp('aipex-bud-home-');
  try {
    makeDirGuarded(aipeDir(ws), [ws]);
    const id = 'w'.repeat(64);
    const sup = 's'.repeat(64);
    const name = 'é'.repeat(40);
    writeGuarded(path.join(home, 'config.json'), JSON.stringify({ liveSessionsCommand: [process.execPath, '-e', `console.log('${id}')`] }), [home]);
    const e = { PATH: env.PATH || '', HOME: home, USERPROFILE: home, AIPEX_HOME: home, AIPEX_LANG: lang };
    const run = (args, extra = {}) => spawnSync(process.execPath, [path.join(root, 'scripts', 'role.mjs'), ...args],
      { cwd: ws, env: { ...e, ...extra }, encoding: 'utf8' });
    const set = run(['set', '--session', id, '--role', 'leader', '--product', name, '--front', name, '--superior', sup]);
    if (set.status !== 0) return null;
    const r = run(['context'], { AIPEX_SESSION_ID: id });
    if (r.status !== 0) return null;
    return JSON.parse(r.stdout).hookSpecificOutput.additionalContext.length;
  } finally {
    removeTreeGuarded(ws, [base]);
    removeTreeGuarded(home, [base]);
  }
}

const item = (group, id, chars, limit, unit = 'characters') => ({
  group, id, chars, tokens: estTokens(chars), limit, unit, status: limit === null ? 'info' : chars > limit ? 'over' : 'ok',
});

/**
 * Every fixed per-session item of Spec 014 §4.4. `fragment` is the rendered installer block text;
 * `sessionStart` maps a language to the worst-case context length. Pure given its inputs plus `root` files.
 */
export function measureBudget({ root, fragment, sessionStart, now = new Date() }) {
  const items = [];
  for (const lang of Object.keys(sessionStart)) {
    if (sessionStart[lang] !== null) items.push(item('sessionStart', `SessionStart (${lang}, worst case)`, sessionStart[lang], MAX_CTX));
  }
  // Spec 013 adjustments are per project: the fixed measure is zero; their cap (1,000) is enforced by `aipex adjust` and the SessionStart hook.
  items.push(item('adjustments', 'injected adjustments', 0, CAP.adjustments));
  let combinedDescriptions = 0;
  for (const [f, k] of shipped(root)) {
    if (k === 'method') continue;
    const { description } = frontMatter(fs.readFileSync(path.join(root, f), 'utf8'));
    combinedDescriptions += description.length;
    items.push(item(k === 'skill' ? 'skillDescription' : 'agentDescription', f.split(path.sep).join('/'), description.length, CAP.description));
  }
  items.push(item('descriptionsCombined', 'descriptions (combined)', combinedDescriptions, CAP.descriptionsCombined));
  const lines = lineCount(fragment);
  items.push({ ...item('installerFragment', 'installer block', fragment.length, null), lines, lineLimit: CAP.block,
    status: lines > CAP.block ? 'over' : 'ok' });
  return { schema: 'aipex/budget/1', measuredAt: now.toISOString().slice(0, 10), formula: 'ceil(chars / 4)', estimated: true,
    items, over: items.filter((i) => i.status === 'over').length };
}
