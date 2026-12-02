#!/usr/bin/env node
// Token measurement for AIPEx (Spec 014 + Spec 028). Offline: no network, no API, Node built-ins only.
// Usage: node scripts/measure-tokens.mjs [--json] [--ledger <router/ledger.jsonl>] [--value <state/value.jsonl>]
//
// Three honesty classes, never mixed:
//   measured      counted from files or from the real hook output in a throwaway workspace (bytes, characters);
//   estimated     tokens = ceil(characters / 4) (Spec 014 §2: a rule of thumb, not a tokenizer), and any counterfactual;
//   not measured  anything that needs data this machine does not have; reported as such, never filled in.
// It writes only inside a temporary directory it removes. It reads --ledger and --value, nothing else, read-only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { estTokens, MAX_CTX } from './lib/context-budget.mjs';
import { measureBudget, worstSessionStart, shipped, frontMatter } from './lib/budget-core.mjs';
import { parseLedger } from './lib/ledger-core.mjs';
import { spendEntries, referenceCostOf } from './lib/spend-core.mjs';
import { parseValueLines, compare } from './lib/value-core.mjs';
import { aipeDir, wsPath, userPath } from './lib/paths.mjs';
import { removeTreeGuarded, makeDirGuarded } from './lib/safe-fs.mjs';
import { renderFragment } from '../install.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TOKEN_FORMULA = 'ceil(characters / 4)';
const ADJUSTMENTS = [['Concise, plain tone.', 'tone'], ['Use pnpm.', 'package-manager'], ['Use English for messages.', 'language'], ['Max line length 100 characters.', 'format'], ['Use camelCase for variables.', 'naming']];
const OVERRIDES = [['policy.profile', 'frugal'], ['policy.caps.parallel.max', '1'], ['policy.caps.parallel.withBrowser', '1']];

const size = (text) => ({ chars: [...text].length, bytes: Buffer.byteLength(text), tokens: estTokens([...text].length) });
const sum = (rows) => rows.reduce((a, r) => ({ chars: a.chars + r.chars, bytes: a.bytes + r.bytes, tokens: a.tokens + r.tokens }), { chars: 0, bytes: 0, tokens: 0 });

/** What SessionStart injects, per scenario, through the real `role.mjs context`, in one throwaway workspace and home. */
export function measureScenarios(root = ROOT) {
  const base = fs.realpathSync(os.tmpdir());
  const ws = fs.mkdtempSync(path.join(base, 'aipex-tok-ws-'));
  const home = fs.mkdtempSync(path.join(base, 'aipex-tok-home-'));
  const env = { PATH: process.env.PATH || '', HOME: home, USERPROFILE: home, AIPEX_HOME: path.join(home, 'aipex-home'), AIPEX_LANG: 'en' };
  const run = (script, args) => spawnSync(process.execPath, [path.join(root, script), ...args], { cwd: ws, env, encoding: 'utf8' });
  const context = () => {
    const r = run('scripts/role.mjs', ['context']);
    if (r.status !== 0) throw new Error(`role.mjs context exited ${r.status}`);
    return JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
  };
  try {
    makeDirGuarded(aipeDir(ws), [ws]);
    const out = [];
    const row = (id, label, note) => out.push({ id, label, note, ...size(context()) });
    row('minimal', 'Minimal install', 'AIPe workspace, no adjustments, no overrides, no role record');
    const added = [];
    for (const [rule, kind] of ADJUSTMENTS) if (run('install.mjs', ['adjust', 'add', rule, '--kind', kind]).status === 0) added.push(kind);
    row('adjustments', `With adjustments (${added.length} rules)`, `adds ${added.length} closed-kind rules from Spec 013`);
    const ov = [];
    for (const [k, v] of OVERRIDES) if (run('install.mjs', ['config', 'set', k, v, '--layer', 'session', '--expires', '2h', '--why', 'measure']).status === 0) ov.push(k);
    row('overrides', `With overrides (${ov.length} active)`, `adds ${ov.length} temporary session overrides (Spec 012 §5) on top of the adjustments`);
    return { scenarios: out, applied: { adjustments: added.length, overrides: ov.length } };
  } finally {
    removeTreeGuarded(ws, [base]);
    removeTreeGuarded(home, [base]);
  }
}

/** Fixed text the harness loads outside the hook: installer block once, descriptions per skill/agent. */
export function measureFixed(root = ROOT) {
  const fragment = size(renderFragment());
  const descriptions = [];
  const bodies = [];
  for (const [f, kind] of shipped(root)) {
    const text = fs.readFileSync(path.join(root, f), 'utf8');
    const { description, body } = frontMatter(text);
    if (kind !== 'method') descriptions.push({ file: f.split(path.sep).join('/'), ...size(description) });
    bodies.push({ file: f.split(path.sep).join('/'), kind, ...size(body) });
  }
  return { fragment, descriptions, descriptionsTotal: sum(descriptions), bodies, bodiesTotal: sum(bodies) };
}

/** Median of before/after value-ledger metrics (Spec 028); a row is shown only with enough samples. */
export function measureValue(valueText, minSample = 10) {
  const { entries, invalid } = parseValueLines(valueText);
  if (!entries.length) return { state: 'not measured', entries: 0, invalid, rows: [] };
  const rows = compare(entries, { minSample }).rows.filter((r) => r.state === 'ok');
  return { state: rows.length ? 'measured' : 'insufficient sample', entries: entries.length, invalid, minSample, rows };
}

/**
 * What routing evidence the router ledger holds. Measured: routed outcomes and their tokens per rung.
 * Estimated: the cost of the same tokens on the strongest rung of the same harness minus the reference cost on the
 * rung actually used (assumes the stronger model would have used the same tokens), only for entries that carry
 * separate input and output tokens and a priced rung. Everything else stays "not measured".
 */
export function measureRouting(ledgerText, catalog) {
  const entries = spendEntries(parseLedger(ledgerText));
  const rungs = new Map(((catalog && catalog.rungs) || []).map((r) => [r.id, r]));
  const top = new Map();
  for (const r of rungs.values()) if (!top.has(r.harness) || r.costIndex > top.get(r.harness).costIndex) top.set(r.harness, r);
  const perRung = {};
  const saved = {};
  let priced = 0;
  for (const e of entries) {
    perRung[e.rung || '(none)'] = (perRung[e.rung || '(none)'] || 0) + e.tokens;
    const used = rungs.get(e.rung);
    const strong = used && top.get(used.harness);
    if (!used || !strong || e.inputTokens === null || e.outputTokens === null) continue;
    const date = new Date(e.at).toISOString().slice(0, 10);
    const a = referenceCostOf(e, used, date);
    const b = referenceCostOf(e, strong, date);
    if (!a || !b || a.currency !== b.currency) continue;
    priced++;
    saved[a.currency] = (saved[a.currency] || 0) + (b.amount - a.amount);
  }
  for (const c of Object.keys(saved)) saved[c] = Math.round(saved[c] * 1e4) / 1e4;
  return { state: entries.length ? 'measured' : 'not measured', outcomes: entries.length, tokensPerRung: perRung, pricedOutcomes: priced,
    estimatedSavedVsStrongestRung: priced ? saved : null };
}

export function measureAll({ root = ROOT, ledgerText = '', valueText = '' } = {}) {
  const { scenarios, applied } = measureScenarios(root);
  const fixed = measureFixed(root);
  const worst = { en: worstSessionStart(root, 'en'), pt: worstSessionStart(root, 'pt') };
  const budget = measureBudget({ root, fragment: renderFragment(), sessionStart: worst });
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'data', 'catalog.json'), 'utf8'));
  const perSession = scenarios.map((s) => ({ id: s.id, hook: s.tokens, fragment: fixed.fragment.tokens, descriptions: fixed.descriptionsTotal.tokens,
    total: s.tokens + fixed.fragment.tokens + fixed.descriptionsTotal.tokens }));
  return {
    schema: 'aipex/measure-tokens/1', formula: TOKEN_FORMULA, applied, scenarios, fixed, worstSessionStart: worst, ceiling: MAX_CTX, perSession,
    overBudget: budget.items.filter((i) => i.status === 'over').map((i) => i.id),
    guard: 'PreToolUse guard prints nothing when it allows (no context injected); it prints a one-line refusal only when it blocks',
    routing: measureRouting(ledgerText, catalog), value: measureValue(valueText),
  };
}

const f = (n) => n.toLocaleString('en-US');
function render(m) {
  const L = [`AIPEx token measurement (offline; tokens = ${m.formula}, an estimate)`, '', 'MEASURED: what is injected, by scenario (SessionStart hook, real role.mjs context)'];
  for (const s of m.scenarios) L.push(`  ${s.label.padEnd(34)} ${String(s.bytes).padStart(5)} B  ${String(s.chars).padStart(5)} chars  ~${s.tokens} tokens`);
  L.push(`  worst case (max ids and names): en ${m.worstSessionStart.en} chars, pt ${m.worstSessionStart.pt} chars; ceiling ${m.ceiling}`);
  L.push('', 'MEASURED: other fixed text', `  installer block (AGENTS.md/GEMINI.md, read once)  ${m.fixed.fragment.bytes} B  ~${m.fixed.fragment.tokens} tokens`,
    `  ${m.fixed.descriptions.length} skill/agent descriptions combined        ${m.fixed.descriptionsTotal.bytes} B  ~${m.fixed.descriptionsTotal.tokens} tokens`,
    `  demand-loaded bodies (skills, agents, method), only when read: ${f(m.fixed.bodiesTotal.bytes)} B  ~${f(m.fixed.bodiesTotal.tokens)} tokens`);
  L.push('', 'ESTIMATED: fixed cost of one session (hook + installer block + descriptions), upper bound if the harness loads all of it');
  for (const p of m.perSession) L.push(`  ${p.id.padEnd(12)} ~${p.total} tokens (${p.hook} + ${p.fragment} + ${p.descriptions})`);
  L.push(m.overBudget.length ? `  OVER BUDGET: ${m.overBudget.join(', ')}` : '  within every Spec 014 cap');
  const r = m.routing;
  L.push('', `AVOIDED, routing: ${r.state}`);
  if (r.state === 'measured') {
    L.push(`  ${r.outcomes} routed outcomes; tokens per rung: ${JSON.stringify(r.tokensPerRung)}`);
    L.push(r.estimatedSavedVsStrongestRung ? `  estimated saving vs the strongest rung (${r.pricedOutcomes} priced outcomes): ${JSON.stringify(r.estimatedSavedVsStrongestRung)}` : '  saving in money: not measured (no outcome carries input and output tokens)');
  } else L.push('  no routed outcome in the ledger given: nothing to compare, no saving is claimed');
  const v = m.value;
  L.push('', `AVOIDED, rework (value ledger): ${v.state}${v.entries ? ` (${v.entries} entries, minimum ${v.minSample} per group)` : ''}`);
  for (const x of v.rows) L.push(`  ${x.kind} ${x.metric}: before ${x.before.median} (n=${x.before.n}) -> after ${x.after.median} (n=${x.after.n}), delta ${x.delta}`);
  L.push('', 'NOT MEASURED: tokens the harness really loads per skill (it is not launched here), tokens saved by proportional context, any real tokenizer count.');
  return L.join('\n');
}

function main(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const read = (p, ok) => { if (!p) return ''; try { return fs.readFileSync(p, 'utf8'); } catch (e) { if (ok) return ''; throw e; } };
  const ledgerPath = get('--ledger') || wsPath(process.cwd(), 'ledger');
  const valuePath = get('--value') || userPath(process.env, 'value');
  const m = measureAll({ ledgerText: read(ledgerPath, true), valueText: read(valuePath, true) });
  console.log(argv.includes('--json') ? JSON.stringify(m, null, 2) : render(m));
  return m.overBudget.length ? 4 : 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
