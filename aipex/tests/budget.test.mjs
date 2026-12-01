// Spec 014 §5 caps, enforced (021 §3.2). Node built-ins only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MAX_CTX, fitContext, estTokens } from '../scripts/lib/context-budget.mjs';
import { CAP, frontMatter, lineCount, shipped as sharedShipped } from '../scripts/lib/budget-core.mjs';
import { aipeDir, wsPath } from '../scripts/lib/paths.mjs';
import { isolatedEnv, fakeAgentop } from './fixtures/agentistics/env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = (p = 'aipex-budget-') => fs.mkdtempSync(path.join(os.tmpdir(), p));

const over = (file, item, actual, limit) =>
  actual > limit ? [`${file}: ${item} ${actual} > ${limit} (+${actual - limit})`] : [];

/** Diagnostics for one Markdown file; `kind` is skill, agent or method. */
function checkFile(file, text, kind) {
  const { description, body } = frontMatter(text);
  const out = [];
  if (kind !== 'method') out.push(...over(file, 'description characters', description.length, CAP.description));
  if (kind === 'skill') out.push(...over(file, 'body lines', lineCount(body), CAP.skillBody));
  return out;
}
const checkBlock = (file, block) => over(file, 'managed block lines', lineCount(block), CAP.block);

function checkCombinedDescriptions(entries) {
  const counts = entries.map(([file, text]) => [file, frontMatter(text).description.length]);
  const total = counts.reduce((sum, [, n]) => sum + n, 0);
  if (total <= CAP.descriptionsCombined) return [];
  const breakdown = counts.map(([file, n]) => `${file}=${n}`).join(', ');
  return [`descriptions (combined): ${total} > ${CAP.descriptionsCombined} (+${total - CAP.descriptionsCombined}) [${breakdown}]`];
}

const shipped = () => sharedShipped(ROOT);
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('A1/A2/A3: every shipped skill, agent and method file is within its cap', () => {
  const list = shipped();
  assert.ok(list.filter(([, k]) => k === 'skill').length >= 4 && list.some(([, k]) => k === 'agent'));
  const diags = list.flatMap(([f, k]) => checkFile(f, read(f), k));
  assert.deepEqual(diags, []);
  for (const [f, k] of list) if (k !== 'method') assert.ok(frontMatter(read(f)).description.length > 0, `${f} has a description`);
});

test('A9: combined skill and agent descriptions are within 3,000 characters and fail with per-item breakdown when over', () => {
  const entries = shipped().filter(([, k]) => k !== 'method').map(([f]) => [f.split(path.sep).join('/'), read(f)]);
  assert.deepEqual(checkCombinedDescriptions(entries), []);
  const rest = entries.slice(1).reduce((sum, [, text]) => sum + frontMatter(text).description.length, 0);
  const atCap = CAP.descriptionsCombined - rest;
  const [firstFile, firstText] = entries[0];
  const withLen = (n) => firstText.replace(/^description:.*$/m, `description: ${'d'.repeat(n)}`);
  assert.deepEqual(checkCombinedDescriptions([[firstFile, withLen(atCap)], ...entries.slice(1)]), []);
  const overDiag = checkCombinedDescriptions([[firstFile, withLen(atCap + 1)], ...entries.slice(1)]);
  assert.equal(overDiag.length, 1);
  assert.match(overDiag[0], /^descriptions \(combined\): 3001 > 3000 \(\+1\) \[/);
  assert.ok(overDiag[0].includes(`${firstFile}=${atCap + 1}`), overDiag[0]);
});

test('A2: a description one character over fails with path, actual, limit and excess', () => {
  const [f] = shipped().find(([, k]) => k === 'skill');
  const text = read(f).replace(/^description:.*$/m, `description: ${'d'.repeat(301)}`);
  assert.deepEqual(checkFile(f, text, 'skill'), [`${f}: description characters 301 > 300 (+1)`]);
  const ok = read(f).replace(/^description:.*$/m, `description: ${'d'.repeat(300)}`);
  assert.deepEqual(checkFile(f, ok, 'skill'), []);
  const [a] = shipped().find(([, k]) => k === 'agent');
  assert.match(checkFile(a, read(a).replace(/^description:.*$/m, `description: ${'d'.repeat(301)}`), 'agent')[0], /\+1\)$/);
});

test('Unicode: length is the JavaScript string length, not bytes', () => {
  const at = (n) => `---\nname: x\ndescription: ${'é'.repeat(n)}\n---\nbody\n`;
  assert.deepEqual(checkFile('x', at(300), 'agent'), []);
  assert.deepEqual(checkFile('x', at(301), 'agent'), ['x: description characters 301 > 300 (+1)']);
  assert.equal(Buffer.byteLength('é'.repeat(300)), 600);
});

test('A3: a skill body one line over fails; a method body of that length passes', () => {
  const [f] = shipped().find(([, k]) => k === 'skill');
  const { body } = frontMatter(read(f));
  const pad = (n) => read(f).replace(/\n+$/, '') + '\nx'.repeat(n - lineCount(body)) + '\n';
  assert.deepEqual(checkFile(f, pad(120), 'skill'), []);
  assert.deepEqual(checkFile(f, pad(121), 'skill'), [`${f}: body lines 121 > 120 (+1)`]);
  assert.deepEqual(checkFile('method/x.md', 'x\n'.repeat(300), 'method'), []);
});

test('token estimate is ceil(chars / 4)', () => {
  assert.deepEqual([0, 1, 4, 5, 1200].map(estTokens), [0, 1, 1, 2, 300]);
});

// --- installer block (A4), rendered through the real installer in a throwaway home ---
function installEnv(home) {
  const e = { ...isolatedEnv(), HOME: home, USERPROFILE: home, AIPEX_HOME: path.join(home, '.aipex'),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(home, 'gitconfig'), AIPEX_LANG: 'en' };
  for (const k of ['AIPEX_WORKSPACE', 'CLAUDE_PROJECT_DIR']) delete e[k];
  return e;
}
const block = (text) => {
  const m = /<!-- aipex:begin -->[\s\S]*?<!-- aipex:end -->\n?/.exec(text);
  return m ? m[0] : '';
};

test('A4: the rendered AGENTS.md and GEMINI.md blocks are each within 40 lines', () => {
  const home = tmp();
  const ws = tmp();
  const r = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--workspace', ws, '--harness', 'codex,gemini'],
    { cwd: ws, env: installEnv(home), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  for (const f of ['AGENTS.md', 'GEMINI.md']) {
    const b = block(fs.readFileSync(path.join(ws, f), 'utf8'));
    assert.ok(b.length > 0, `${f} has the block`);
    assert.deepEqual(checkBlock(f, b), []);
    assert.deepEqual(checkBlock(f, b + 'x\n'.repeat(41 - lineCount(b))), [`${f}: managed block lines 41 > 40 (+1)`]);
  }
});

// --- SessionStart (A5, A6) ---
const ROLE = path.join(ROOT, 'scripts', 'role.mjs');
function role(cwd, args, home, env = {}) {
  const e = { ...isolatedEnv(), AIPEX_HOME: home, HOME: home, AIPEX_LANG: 'en', ...env };
  for (const k of ['AIPEX_SESSION_ID', 'AIPEX_WORKSPACE', 'CLAUDE_PROJECT_DIR']) if (!(k in env)) delete e[k];
  return spawnSync(process.execPath, [ROLE, ...args], { cwd, env: e, encoding: 'utf8' });
}

test('A6: a plain folder gets {} and zero characters', () => {
  const r = role(tmp(), ['context'], tmp());
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), '{}');
});

test('A5: worst case of today\'s lines (max ids and names, dead superior) fits 1,200 in en and pt', () => {
  const ws = tmp();
  const home = tmp();
  fs.mkdirSync(aipeDir(ws));
  const id = 'w'.repeat(64);
  const sup = 's'.repeat(64);
  const name = 'é'.repeat(40);
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ liveSessionsCommand: [process.execPath, '-e', `console.log('${id}')`] }));
  const set = role(ws, ['set', '--session', id, '--role', 'leader', '--product', name, '--front', name, '--superior', sup], home);
  assert.equal(set.status, 0, set.stderr);
  for (const lang of ['en', 'pt']) {
    const r = role(ws, ['context'], home, { AIPEX_SESSION_ID: id, AIPEX_LANG: lang });
    assert.equal(r.status, 0);
    const ctx = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
    assert.ok(ctx.includes(sup) && ctx.includes(name), 'the dead-superior line is present');
    assert.ok(ctx.length <= MAX_CTX, `${lang}: ${ctx.length} > ${MAX_CTX}`);
    assert.equal(r.stderr, '');
  }
  assert.ok(fs.existsSync(wsPath(ws, 'roles')));
});

test('A5 (018 §3.8, 019 §4): worst case with dead superior, ROLE_MISMATCH and incomplete handoff fits 1,200 in en and pt', () => {
  const ws = tmp();
  const home = tmp();
  fs.mkdirSync(aipeDir(ws));
  const id = 'w'.repeat(64);
  const old = 'o'.repeat(64);
  const sub = 'x'.repeat(64);
  const name = 'é'.repeat(40);
  const stub = fakeAgentop({ sessions: [{ id, status: 'running', label: 'no tag here' }] });
  const steps = Object.fromEntries(['announce', 'clear', 'role', 'link', 'group', `adopt:${sub}`, `notify:${sub}`, 'retire', 'close']
    .map((s, i) => [s, { status: i < 5 ? 'done' : 'pending', code: null, attempts: 0, at: null }]));
  fs.mkdirSync(wsPath(ws, 'roles'), { recursive: true });
  fs.writeFileSync(path.join(wsPath(ws, 'roles'), `${id}.json`), JSON.stringify({ id, role: 'leader', product: name, front: name,
    superior: 's'.repeat(64), since: '2026-11-24T00:00:00.000Z', inherited: { from: old, at: '2026-11-24T00:00:00.000Z', transport: 'agentistics', steps } }));
  for (const lang of ['en', 'pt']) {
    const r = role(ws, ['context'], home, { PATH: stub.env().PATH, AIPEX_SESSION_ID: id, AIPEX_LANG: lang });
    const ctx = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
    assert.ok(ctx.includes('ROLE_MISMATCH') && ctx.includes(`"adopt:${sub}"`) && ctx.includes(`${'s'.repeat(64)} `), ctx);
    assert.ok(ctx.length <= MAX_CTX, `${lang}: ${ctx.length} > ${MAX_CTX}`);
    assert.ok(!/Tip:|Dica:|hints off/.test(ctx), 'the hint never reaches SessionStart');
  }
});

test('A5: over 1,200 the payload is one explicit line, never a slice', () => {
  const line = (o) => `OVER_BUDGET ${o.actual} of ${o.limit} (+${o.excess})`;
  assert.equal(MAX_CTX, 1200);
  const fits = 'a'.repeat(1200);
  assert.deepEqual(fitContext(fits, line), { text: fits, over: null });
  const big = 'rule one.\n' + 'b'.repeat(1191);
  const r = fitContext(big, line);
  assert.deepEqual(r.over, { actual: 1201, limit: 1200, excess: 1 });
  assert.equal(r.text, 'OVER_BUDGET 1201 of 1200 (+1)');
  assert.ok(!r.text.includes('rule one'));
});

// --- `aipex doctor --budget --json` reports the same counts as this test (014 §6 A7, §7 CLI) ---
test('A7: doctor --budget --json lists every fixed item with ceil(chars / 4) and matches the measured counts', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), 'doctor', '--budget', '--json'],
    { env: { ...installEnv(tmp()), AIPEX_LANG: 'en' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const b = JSON.parse(r.stdout).data.budget;
  assert.equal(b.formula, 'ceil(chars / 4)');
  for (const i of b.items) assert.equal(i.tokens, estTokens(i.chars), i.id);
  const desc = b.items.filter((i) => /Description$/.test(i.group));
  const expected = shipped().filter(([, k]) => k !== 'method');
  assert.deepEqual(desc.map((i) => i.id).sort(), expected.map(([f]) => f.split(path.sep).join('/')).sort());
  for (const i of desc) assert.equal(i.chars, frontMatter(read(i.id)).description.length, i.id);
  const combined = b.items.find((i) => i.group === 'descriptionsCombined');
  assert.ok(combined && combined.id === 'descriptions (combined)' && combined.limit === CAP.descriptionsCombined);
  assert.equal(combined.chars, desc.reduce((sum, i) => sum + i.chars, 0));
  assert.equal(combined.status, 'ok');
  const frag = b.items.find((i) => i.group === 'installerFragment');
  assert.ok(frag && frag.lines <= CAP.block);
  for (const lang of ['en', 'pt']) {
    const s = b.items.find((i) => i.id === `SessionStart (${lang}, worst case)`);
    assert.ok(s && s.chars <= MAX_CTX && s.limit === MAX_CTX, lang);
  }
  assert.ok(b.items.some((i) => i.group === 'adjustments'));
  assert.equal(b.over, 0);
});
